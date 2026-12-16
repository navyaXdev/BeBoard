import type { ReactNode } from 'react';
import type { DrawingTool } from '../../types/drawing';

interface IconProps {
  className?: string;
}

function Svg({
  children,
  className = 'h-[18px] w-[18px]',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {children}
    </svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  );
}

export function UnlockIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    </Svg>
  );
}

export function HandIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M18 11V6a2 2 0 0 0-4 0v4" />
      <path d="M14 10V4a2 2 0 0 0-4 0v6" />
      <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
      <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.8-6-2.5L3 16a2 2 0 0 1 2.8-2.8L8 15" />
    </Svg>
  );
}

export function SelectIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m4 4 7 16 2.5-6.5L20 11 4 4Z" />
      <path d="m13.5 13.5 5 5" />
    </Svg>
  );
}

export function RectIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
    </Svg>
  );
}

export function DiamondIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3 21 12 12 21 3 12 12 3Z" />
    </Svg>
  );
}

export function EllipseIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <ellipse cx="12" cy="12" rx="9" ry="6" />
    </Svg>
  );
}

export function CircleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8" />
    </Svg>
  );
}

export function TriangleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 4 21 19H3L12 4Z" />
    </Svg>
  );
}

export function StarIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1L3.2 9.4l6.1-.9L12 3Z" />
    </Svg>
  );
}

export function LineIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="5" y1="19" x2="19" y2="5" />
    </Svg>
  );
}

export function ArrowToolIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="5" y1="19" x2="19" y2="5" />
      <polyline points="10 5 19 5 19 14" />
    </Svg>
  );
}

export function PenIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </Svg>
  );
}

export function PencilIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m14 6 4 4" />
    </Svg>
  );
}

export function ChalkIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m4 17 11-11 4 4-11 11H4v-4Z" />
      <path d="M12 9l4 4" />
      <path d="M4 21h16" />
    </Svg>
  );
}

export function TextToolIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <polyline points="4 7 4 4 20 4 20 7" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <line x1="8" y1="20" x2="16" y2="20" />
    </Svg>
  );
}

export function ImageToolIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m21 15-5-5L5 20" />
    </Svg>
  );
}

export function EraserIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.8-9.8a2 2 0 0 1 2.8 0l4.4 4.4a2 2 0 0 1 0 2.8L11 21H7Z" />
      <path d="M22 21H7" />
      <path d="m9 9 6 6" />
    </Svg>
  );
}

export function EyedropperIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m2 22 4-1 9.5-9.5-3-3L3 18l-1 4Z" />
      <path d="m14 7 3-3a2.1 2.1 0 0 1 3 3l-3 3" />
      <path d="m11 6 7 7" />
    </Svg>
  );
}

export function MoreToolsIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function UndoDrawIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </Svg>
  );
}

export function RedoDrawIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </Svg>
  );
}

export function SlidersIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="17" x2="20" y2="17" />
      <circle cx="9" cy="7" r="2.2" fill="currentColor" />
      <circle cx="15" cy="17" r="2.2" fill="currentColor" />
    </Svg>
  );
}

export function HelpQuestionIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.6 2.6 0 0 1 5 .8c0 1.8-2.5 2.1-2.5 3.7" />
      <circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

export function CheckMarkIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <polyline points="5 12 10 17 19 7" />
    </Svg>
  );
}

export function NoFillIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8" />
      <line x1="6.3" y1="6.3" x2="17.7" y2="17.7" />
    </Svg>
  );
}

export function PaletteIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.2A4.8 4.8 0 0 0 21 9.6C21 5.9 16.9 3 12 3Z" />
      <circle cx="7.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="11" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="8.5" r="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function DuplicateIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="8" y="8" width="12" height="12" rx="1.5" />
      <path d="M16 8V6a1.5 1.5 0 0 0-1.5-1.5h-9A1.5 1.5 0 0 0 4 6v9A1.5 1.5 0 0 0 5.5 16H8" />
    </Svg>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6h16" />
      <path d="M9 6V4h6v2" />
      <path d="M6 6l1 14a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 20l1-14" />
      <line x1="10" y1="10" x2="10" y2="17" />
      <line x1="14" y1="10" x2="14" y2="17" />
    </Svg>
  );
}

export function UnlinkIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m18.5 11.5 1.2-1.2a3.5 3.5 0 0 0-5-5l-1.2 1.2" />
      <path d="m5.5 12.5-1.2 1.2a3.5 3.5 0 0 0 5 5l1.2-1.2" />
      <line x1="8" y1="4" x2="10" y2="8" />
      <line x1="14" y1="16" x2="16" y2="20" />
    </Svg>
  );
}

export function LayerUpIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <polyline points="6 14 12 8 18 14" />
    </Svg>
  );
}

export function LayerTopIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="5" y1="5" x2="19" y2="5" />
      <polyline points="7 13 12 8 17 13" />
      <line x1="12" y1="8" x2="12" y2="20" />
    </Svg>
  );
}

export function LayerDownIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <polyline points="6 10 12 16 18 10" />
    </Svg>
  );
}

export function LayerBottomIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="5" y1="19" x2="19" y2="19" />
      <polyline points="7 11 12 16 17 11" />
      <line x1="12" y1="4" x2="12" y2="16" />
    </Svg>
  );
}

export function AlignLeftIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="14" y2="12" />
      <line x1="4" y1="18" x2="17" y2="18" />
    </Svg>
  );
}

export function AlignCenterIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="7" y1="12" x2="17" y2="12" />
      <line x1="5" y1="18" x2="19" y2="18" />
    </Svg>
  );
}

export function AlignRightIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="10" y1="12" x2="20" y2="12" />
      <line x1="7" y1="18" x2="20" y2="18" />
    </Svg>
  );
}

export function GridSnapIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <line x1="9.3" y1="4" x2="9.3" y2="20" />
      <line x1="14.7" y1="4" x2="14.7" y2="20" />
      <line x1="4" y1="9.3" x2="20" y2="9.3" />
      <line x1="4" y1="14.7" x2="20" y2="14.7" />
    </Svg>
  );
}

export function ChevronSmallDownIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <polyline points="6 9 12 15 18 9" />
    </Svg>
  );
}

export function CopyStyleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 19v-7a6 6 0 0 1 12 0v7" />
      <rect x="8" y="4" width="8" height="4" rx="1" />
      <line x1="12" y1="12" x2="12" y2="20" />
    </Svg>
  );
}

export function RenderToolIcon({
  tool,
  className,
}: {
  tool: DrawingTool;
  className?: string;
}) {
  switch (tool) {
    case 'hand':
      return <HandIcon className={className} />;
    case 'select':
      return <SelectIcon className={className} />;
    case 'rect':
      return <RectIcon className={className} />;
    case 'diamond':
      return <DiamondIcon className={className} />;
    case 'ellipse':
      return <EllipseIcon className={className} />;
    case 'circle':
      return <CircleIcon className={className} />;
    case 'triangle':
      return <TriangleIcon className={className} />;
    case 'star':
      return <StarIcon className={className} />;
    case 'line':
      return <LineIcon className={className} />;
    case 'arrow':
      return <ArrowToolIcon className={className} />;
    case 'pen':
      return <PenIcon className={className} />;
    case 'pencil':
      return <PencilIcon className={className} />;
    case 'chalk':
      return <ChalkIcon className={className} />;
    case 'textbox':
      return <TextToolIcon className={className} />;
    case 'eraser':
      return <EraserIcon className={className} />;
    case 'eyedropper':
      return <EyedropperIcon className={className} />;
  }
}
