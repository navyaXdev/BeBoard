import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useThemeStore } from '../../store/useThemeStore';
import { computeRoomLayout } from './environmentLayout';
import { getEnvironmentPalette } from './environmentTheme';
import { RoomFurniture } from './RoomFurniture';
import { RoomShell } from './RoomShell';

/**
 * Enclosed Detective Case Room surrounding BeBoard.
 * Subscribes strictly to `bounds` and UI `theme` — never board surface type,
 * drawings, notes, photos, or documents. Zero useFrame work, zero pointer handlers.
 */
export function Environment3D() {
  const bounds = useBoardStore((s) => s.bounds);
  const theme = useThemeStore((s) => s.theme);
  const invalidate = useThree((s) => s.invalidate);

  const layout = useMemo(() => computeRoomLayout(bounds), [bounds]);
  const palette = getEnvironmentPalette(theme);

  useEffect(() => {
    invalidate();
  }, [bounds, theme, invalidate]);

  return (
    <group name="beboard-environment">
      <RoomShell layout={layout} palette={palette} />
      <RoomFurniture layout={layout} palette={palette} />
    </group>
  );
}
