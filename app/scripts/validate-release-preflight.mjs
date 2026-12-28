import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function checkReleasePreflight(rootDir) {
  const errors = [];
  const warnings = [];

  const pkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { ok: false, version: null, buildNumber: null, signedEnvConfigured: false, errors: ['Missing root package.json'], warnings };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';
  if (!SEMVER_RE.test(version)) {
    errors.push(`Invalid semantic version in package.json: "${version}"`);
  }

  // Check single-source DESKTOP_BUILD_NUMBER
  const versionInfoPath = path.join(rootDir, 'app', 'electron', 'shared', 'versionInfo.ts');
  let buildNumber = null;
  if (!fs.existsSync(versionInfoPath)) {
    errors.push('Missing app/electron/shared/versionInfo.ts');
  } else {
    const src = fs.readFileSync(versionInfoPath, 'utf8');
    const match = /DESKTOP_BUILD_NUMBER\s*=\s*(\d+)/.exec(src);
    if (!match || Number(match[1]) <= 0) {
      errors.push('DESKTOP_BUILD_NUMBER must be a positive integer in app/electron/shared/versionInfo.ts');
    } else {
      buildNumber = Number(match[1]);
    }
  }

  // Verify official icon and branding assets
  const requiredAssets = [
    'app/assets/icons/icon.ico',
    'app/assets/icons/icon.png',
    'public/branding/beboard-logo-full.png',
    'public/branding/beboard-icon.png',
  ];
  for (const rel of requiredAssets) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Missing required branding asset: ${rel}`);
    } else if (fs.statSync(abs).size === 0) {
      errors.push(`Empty branding asset: ${rel}`);
    }
  }

  // Verify electron-builder.yml critical safety & update invariants
  const cfgPath = path.join(rootDir, 'app', 'config', 'electron-builder.yml');
  if (!fs.existsSync(cfgPath)) {
    errors.push('Missing app/config/electron-builder.yml');
  } else {
    const yaml = fs.readFileSync(cfgPath, 'utf8');
    const checks = [
      { re: /^appId:\s*com\.beboard\.desktop\s*$/m, msg: 'electron-builder.yml must set appId: com.beboard.desktop' },
      { re: /^productName:\s*BeBoard\s*$/m, msg: 'electron-builder.yml must set productName: BeBoard' },
      { re: /^asar:\s*true\s*$/m, msg: 'electron-builder.yml must keep asar: true' },
      { re: /^\s+deleteAppDataOnUninstall:\s*false\s*$/m, msg: 'electron-builder.yml must keep deleteAppDataOnUninstall: false' },
      { re: /^\s+verifyUpdateCodeSignature:\s*true\s*$/m, msg: 'electron-builder.yml must keep verifyUpdateCodeSignature: true' },
      { re: /^\s+(?:-\s+)?provider:\s*github\s*$/m, msg: 'electron-builder.yml must configure GitHub publish provider' },
      { re: /^\s+owner:\s*\S+/m, msg: 'electron-builder.yml must set GitHub owner' },
      { re: /^\s+repo:\s*\S+/m, msg: 'electron-builder.yml must set GitHub repo' },
    ];
    for (const c of checks) {
      if (!c.re.test(yaml)) errors.push(c.msg);
    }
  }

  // Verify signing environment status without ever printing secret values
  const hasCsc = Boolean(process.env.WIN_CSC_LINK || process.env.CSC_LINK);
  if (!hasCsc) {
    warnings.push('No Windows code-signing certificate configured (WIN_CSC_LINK / CSC_LINK not set). Build will be unsigned and trigger SmartScreen warnings.');
  }

  // Check license file existence honestly
  const licenseExists = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].some((name) =>
    fs.existsSync(path.join(rootDir, name))
  );
  if (!licenseExists) {
    warnings.push('No LICENSE file found at repository root; installer omits EULA screen intentionally.');
  }

  return {
    ok: errors.length === 0,
    version,
    buildNumber,
    signedEnvConfigured: hasCsc,
    errors,
    warnings,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(__dirname, '../..');
  const result = checkReleasePreflight(rootDir);

  process.stdout.write(`[preflight] BeBoard v${result.version ?? 'unknown'} (Build ${result.buildNumber ?? '?'})\n`);
  process.stdout.write(`[preflight] Code signing env configured: ${result.signedEnvConfigured ? 'yes' : 'no (unsigned internal build)'}\n`);
  for (const w of result.warnings) {
    process.stdout.write(`[preflight] WARN: ${w}\n`);
  }
  for (const e of result.errors) {
    process.stderr.write(`[preflight] ERROR: ${e}\n`);
  }
  if (!result.ok) {
    process.exit(1);
  }
  process.stdout.write('[preflight] OK\n');
}
