import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_IMAGE_FILE_BYTES, MAX_PHOTOS, PHOTOS_STORAGE_KEY } from '../types/photo';
import { loadPhotosFromStorage, usePhotosStore } from '../store/usePhotosStore';
import { inspectImageHeader, validateImageFile } from './imageProcessor';
import {
  type ImageBlobStore,
  IndexedDbImageStore,
  ORPHAN_GRACE_MS,
  type StoredImageRecord,
  canDeleteImageBlob,
  cleanupOrphanImages,
} from './imageStorage';

function makePngHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  new DataView(b.buffer).setUint32(16, width, false);
  new DataView(b.buffer).setUint32(20, height, false);
  return b;
}

function makeJpegHeader(width: number, height: number): Uint8Array {
  // FF D8 FF E0 (len=4, pad) FF C0 SOF0 (len=11, prec=8, H, W)
  const b = new Uint8Array(22);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xe0;
  b[4] = 0x00;
  b[5] = 0x04;
  b[8] = 0xff;
  b[9] = 0xc0; // SOF0
  b[10] = 0x00;
  b[11] = 0x0b;
  b[12] = 0x08;
  new DataView(b.buffer).setUint16(13, height, false);
  new DataView(b.buffer).setUint16(15, width, false);
  return b;
}

function makeWebpVp8Header(width: number, height: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  b.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  b.set([0x56, 0x50, 0x38, 0x20], 12); // "VP8 "
  b[23] = 0x9d;
  b[24] = 0x01;
  b[25] = 0x2a;
  b[26] = width & 0xff;
  b[27] = (width >> 8) & 0x3f;
  b[28] = height & 0xff;
  b[29] = (height >> 8) & 0x3f;
  return b;
}

function makeWebpVp8lHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(25);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  b.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  b.set([0x56, 0x50, 0x38, 0x4c], 12); // "VP8L"
  b[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  b[21] = bits & 0xff;
  b[22] = (bits >> 8) & 0xff;
  b[23] = (bits >> 16) & 0xff;
  b[24] = (bits >> 24) & 0xff;
  return b;
}

function makeWebpVp8xHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set([0x52, 0x49, 0x46, 0x46], 0);
  b.set([0x57, 0x45, 0x42, 0x50], 8);
  b.set([0x56, 0x50, 0x38, 0x58], 12); // "VP8X"
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  b[24] = wMinus1 & 0xff;
  b[25] = (wMinus1 >> 8) & 0xff;
  b[26] = (wMinus1 >> 16) & 0xff;
  b[27] = hMinus1 & 0xff;
  b[28] = (hMinus1 >> 8) & 0xff;
  b[29] = (hMinus1 >> 16) & 0xff;
  return b;
}

/**
 * Lightweight fake IDBFactory backing IndexedDbImageStore in Node/Vitest without extra deps.
 */
function createFakeIdbFactory() {
  const records = new Map<string, StoredImageRecord>();
  let failWrites = false;

  const factory = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore: () => ({
                put: (rec: StoredImageRecord) => {
                  if (failWrites) {
                    queueMicrotask(() => {
                      tx.error = new Error('QuotaExceededError');
                      (tx.onerror as (() => void) | null)?.();
                    });
                    return {};
                  }
                  records.set(rec.id, rec);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
                get: (id: string) => {
                  const getReq: Record<string, unknown> = {
                    result: undefined,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    getReq.result = records.get(id);
                    (getReq.onsuccess as (() => void) | null)?.();
                  });
                  return getReq;
                },
                delete: (id: string) => {
                  records.delete(id);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
                getAll: () => {
                  const listReq: Record<string, unknown> = {
                    result: [],
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    listReq.result = Array.from(records.values());
                    (listReq.onsuccess as (() => void) | null)?.();
                  });
                  return listReq;
                },
              }),
            };
            return tx;
          },
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    records,
    setFailWrites: (v: boolean) => {
      failWrites = v;
    },
  };
}

function installMockStorage(initial: Record<string, string> = {}, failSet = false) {
  const store = new Map<string, string>(Object.entries(initial));
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failSet) throw new Error('QuotaExceededError');
      store.set(k, String(v));
    },
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', { localStorage: mockLocalStorage });
  return store;
}

describe('imageProcessor binary header validation & limits', () => {
  it('accepts valid PNG, JPEG and WebP (VP8, VP8L, VP8X) headers and reads real dimensions', () => {
    expect(inspectImageHeader(makePngHeader(800, 600))).toEqual({
      valid: true,
      format: 'png',
      width: 800,
      height: 600,
    });
    expect(inspectImageHeader(makeJpegHeader(1920, 1080))).toEqual({
      valid: true,
      format: 'jpeg',
      width: 1920,
      height: 1080,
    });
    expect(inspectImageHeader(makeWebpVp8Header(640, 480))).toEqual({
      valid: true,
      format: 'webp',
      width: 640,
      height: 480,
    });
    expect(inspectImageHeader(makeWebpVp8lHeader(1024, 768))).toEqual({
      valid: true,
      format: 'webp',
      width: 1024,
      height: 768,
    });
    expect(inspectImageHeader(makeWebpVp8xHeader(1600, 900))).toEqual({
      valid: true,
      format: 'webp',
      width: 1600,
      height: 900,
    });
  });

  it('rejects SVG, GIF, HEIC, wrong WebP header, >15 MB files, and >16,000,000 px images before decoding', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(inspectImageHeader(svg).valid).toBe(false);

    const gif = new TextEncoder().encode('GIF89a......');
    expect(inspectImageHeader(gif).valid).toBe(false);

    const heic = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic....')]);
    expect(inspectImageHeader(heic).valid).toBe(false);

    // Bad RIFF..NOTW signature
    const badWebp = makeWebpVp8Header(100, 100);
    badWebp[8] = 0x58;
    expect(inspectImageHeader(badWebp).valid).toBe(false);

    // > 16,000,000 pixels (e.g. 5000 x 4000 = 20,000,000)
    const hugePng = new Blob([Uint8Array.from(makePngHeader(5000, 4000))], { type: 'image/png' });
    const hugeCheck = await validateImageFile(hugePng);
    expect(hugeCheck.valid).toBe(false);

    // Size limit > 15 MB
    const oversizedBlob = {
      size: MAX_IMAGE_FILE_BYTES + 1,
      slice: () => new Blob([]),
    } as unknown as Blob;
    const sizeCheck = await validateImageFile(oversizedBlob);
    expect(sizeCheck.valid).toBe(false);
  });
});

describe('imageStorage (fake IndexedDB), orphan safety, duplicate ref-count & store rollback', () => {
  beforeEach(() => {
    installMockStorage();
    usePhotosStore.setState({
      photos: [],
      metadataParsedOk: true,
      selectedPhotoId: null,
      statusMessage: null,
      indexedDbUnavailable: false,
    });
  });

  it('saves, loads, lists, and deletes blobs in IndexedDbImageStore', async () => {
    const fake = createFakeIdbFactory();
    const store = new IndexedDbImageStore(fake.factory);
    const blob = new Blob(['webp-bytes'], { type: 'image/webp' });

    await store.save('img-1', blob, 12345);
    expect(await store.listIds()).toEqual(['img-1']);
    const loaded = await store.load('img-1');
    expect(loaded).not.toBeNull();
    expect(await loaded!.text()).toBe('webp-bytes');

    await store.delete('img-1');
    expect(await store.listIds()).toEqual([]);
  });

  it('runs orphan cleanup ONLY when metadata parsed cleanly and only deletes orphans > 10 minutes old', async () => {
    const fake = createFakeIdbFactory();
    const store = new IndexedDbImageStore(fake.factory);
    const now = 1_000_000_000;

    await store.save('keep-referenced', new Blob(['a']), now - ORPHAN_GRACE_MS * 2);
    await store.save('recent-orphan-other-tab', new Blob(['b']), now - 60_000);
    await store.save('stale-orphan', new Blob(['c']), now - ORPHAN_GRACE_MS - 5000);

    // Corrupt localStorage -> must skip orphan cleanup completely
    const skipped = await cleanupOrphanImages(
      store,
      new Set(['keep-referenced']),
      false,
      now
    );
    expect(skipped).toEqual([]);
    expect(await store.listIds()).toHaveLength(3);

    // Valid metadata -> deletes ONLY stale-orphan (> 10 minutes old), keeps recent orphan & referenced
    const deleted = await cleanupOrphanImages(
      store,
      new Set(['keep-referenced']),
      true,
      now
    );
    expect(deleted).toEqual(['stale-orphan']);
    expect(await store.listIds()).toEqual([
      'keep-referenced',
      'recent-orphan-other-tab',
    ]);
  });

  it('handles IndexedDB failures, rolls back blob if localStorage save fails, falls back on invalid localStorage, and reference-counts duplicates', async () => {
    installMockStorage({ [PHOTOS_STORAGE_KEY]: '{invalid-json' });
    expect(loadPhotosFromStorage()).toEqual({ photos: [], parsedOk: false });

    // 1. Blob save failure leaves zero metadata
    const fakeFail = createFakeIdbFactory();
    fakeFail.setFailWrites(true);
    const failStore: ImageBlobStore = new IndexedDbImageStore(fakeFail.factory);
    installMockStorage();
    const failedId = await usePhotosStore
      .getState()
      .addProcessedPhoto(
        { blob: new Blob(['x']), aspect: 1.5 },
        0,
        0,
        DEFAULT_BOUNDS,
        [],
        failStore
      );
    expect(failedId).toBeNull();
    expect(usePhotosStore.getState().photos).toHaveLength(0);
    expect(usePhotosStore.getState().statusMessage).toContain('Could not save the photo');

    // 2. Blob save succeeds but localStorage.setItem throws -> blob rolled back cleanly
    const fakeOk = createFakeIdbFactory();
    const okStore = new IndexedDbImageStore(fakeOk.factory);
    installMockStorage({}, true);
    const rolledBackId = await usePhotosStore
      .getState()
      .addProcessedPhoto(
        { blob: new Blob(['x']), aspect: 1.5 },
        0,
        0,
        DEFAULT_BOUNDS,
        [],
        okStore
      );
    expect(rolledBackId).toBeNull();
    expect(await okStore.listIds()).toEqual([]);

    // 3. Successful save, duplicate sharing imageId, reference-counted deletion & 60-photo limit
    installMockStorage();
    const p1 = await usePhotosStore
      .getState()
      .addProcessedPhoto(
        { blob: new Blob(['imgdata']), aspect: 1.5 },
        0,
        0,
        DEFAULT_BOUNDS,
        [],
        okStore
      );
    expect(p1).toBeTruthy();
    const p2 = usePhotosStore.getState().duplicatePhoto(p1!, DEFAULT_BOUNDS);
    expect(p2).toBeTruthy();
    expect(usePhotosStore.getState().photos).toHaveLength(2);
    const sharedImgId = usePhotosStore.getState().photos[0].imageId;
    expect(usePhotosStore.getState().photos[1].imageId).toBe(sharedImgId);

    // Deleting p1 must keep image blob because p2 still references it
    await usePhotosStore.getState().deletePhoto(p1!, okStore);
    expect(canDeleteImageBlob(usePhotosStore.getState().photos, sharedImgId)).toBe(false);
    expect(await okStore.load(sharedImgId)).not.toBeNull();

    // Deleting last copy p2 deletes blob from IndexedDB
    await usePhotosStore.getState().deletePhoto(p2!, okStore);
    expect(await okStore.load(sharedImgId)).toBeNull();

    // 60-photo limit prevents adding/duplicating past 60
    const sixty = Array.from({ length: MAX_PHOTOS }, (_, idx) => ({
      id: `p-${idx}`,
      imageId: `img-${idx}`,
      caption: '',
      x: 0,
      y: 0,
      width: 3.2,
      aspect: 1.33,
      rotation: 0,
      zIndex: idx + 1,
      createdAt: idx + 1,
    }));
    usePhotosStore.setState({ photos: sixty });
    expect(usePhotosStore.getState().duplicatePhoto('p-0', DEFAULT_BOUNDS)).toBeNull();
    expect(usePhotosStore.getState().statusMessage).toContain('60');
  });
});
