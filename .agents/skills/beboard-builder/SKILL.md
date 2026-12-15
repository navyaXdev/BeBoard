---
name: beboard-builder
description: Guides development of BeBoard, a 3D green investigation and planning board built with React, TypeScript and React Three Fiber. Use when planning, building, fixing or testing any BeBoard feature, including the 3D board, resizing, pinned notes, images, strings, saving, login or backend.
---

# BeBoard Builder

## Product
A web-based 3D investigation and planning board. Users pin notes, images and
plans on a resizable green board and connect them with strings.

## Roadmap (build one step at a time)
1. 3D green board that the user can resize. Save size in localStorage.
2. (In progress — sticky notes implemented) Pin, move, edit and delete notes and images. Connect pins with strings.
3. Backend, login, database, image storage and multiple boards.
4. Sharing and live teamwork.

Work only on the step the user asks for. Never start the next step on your own.

## Tech stack
- Frontend: React, TypeScript, Vite, Tailwind CSS
- 3D: Three.js, @react-three/fiber, @react-three/drei
- State: Zustand
- Backend (Step 3 onward): Supabase (PostgreSQL, Auth, Storage, Realtime)
- Testing: Vitest for logic, browser testing for interaction

Ask before adding any other major library or changing the stack.

## Board rules
- Store the board as bounds: left, right, top, bottom, in world units.
- Dragging one edge changes only that edge. Pinned items never move on resize.
- Default 16 x 9, minimum 8 x 5, maximum 60 x 40, snap to 1 unit.
- Textures tile and never stretch. Frame thickness stays constant.
- Disable camera controls during any drag.
- Every change to the board supports undo and redo.

## Notes
- Data model (`src/types/note.ts`, `src/store/useNotesStore.ts`): `id`, `text` (max `280` chars), `color` (`yellow` default, `pink`, `orange`, `white`, `blue`), `x`, `y`, `rotation` (`-3°..+3°`), `zIndex`, `createdAt`, plus formatting fields: `textSize` (`'auto'` default, `'s' | 'm' | 'l' | 'xl'`), `fontFamily` (`'caveat'` default, `'permanent-marker' | 'barlow-condensed' | 'ibm-plex-mono'`), `bold` (`false`), `italic` (`false`), `textColor` (`'dark'` default, `'blue' | 'red' | 'black'`), `align` (`'left'` default, `'center' | 'right'`), and `noteSize` (`'medium'` default `2.4u`, `'small'` `1.8u`, `'large'` `3.2u`), saved in `localStorage` (`"beboard.notes.v1"`) with empty-array fallback.
- Migration: legacy notes saved in `"beboard.notes.v1"` without formatting fields (or with invalid values) are backfilled with defaults on load — never dropped or corrupted. Font switches preserve saved `bold`/`italic` values even while disabled for unsupported fonts.
- Notes are stored in board world units (fixed world coordinates, never offsets from board center), so resizing any edge never moves a note.
- Shortcut guard: while editing a note in the `<textarea>` overlay (`editingNoteId !== null` or input focus), NO app shortcuts (`1`–`6`, `G`, `N`, `Delete`, `Ctrl+Z`, `Ctrl+Y`) may fire, and `Escape` in the textarea finishes editing without closing other popovers. `Delete` removes a selected note (never `Backspace`).
- Real-size clamp (`clampNoteToBoard`, `clampBoundsForNotes`): note dragging, changing a note to `small`/`medium`/`large` near an edge, and board handle/Size-panel shrinking all clamp using each note's real `noteSize` dimensions (`1.8u`, `2.4u`, `3.2u`), keeping the opposite board edge fixed and skipping undo history on clamped no-ops.

## Camera
- Presets (keys `1`–`6`, startup is always `Angled`; `Reset` & `Fit` return to `Angled`):
  1. `Front` (`0°` azimuth, `0°` elevation)
  2. `Angled` (`11°` azimuth, `-6°` elevation — default)
  3. `Top-Down` (`0°` azimuth, `86°` overhead elevation with board top pointing up and no gimbal flip)
  4. `Left` (`-35°` azimuth)
  5. `Right` (`+35°` azimuth)
  6. `Close-Up` (centered zoom scaled to board bounds)
- Presets are computed from board bounds (`8×5` to `60×40`), easing smoothly over `700ms` (or instant under `prefers-reduced-motion`) and cancelling immediately on manual drag/wheel.
- Mouse modes (persisted in `localStorage` with `'pan'` fallback): `Pan` (left-drag pans, right-drag orbits), `Orbit` (left-drag orbits, right/middle-drag pans), `Locked` (rotation disabled; left-drag pans, keeps current view). Scroll/pinch zoom, double-click focus, orbit limits (never behind board or below floor), and resize-handle priority work in every mode.

## Visual style
Matte dark green surface, chalk texture, bevelled wooden frame, warm top light,
soft shadows on a wall. It should feel like a real physical object.

## UI theme
- Theme: "Detective Game HUD" — unified aged manila paper & dark ink detective desk interface across all four 2D surfaces (top-left dossier tab, Size panel, bottom toolbar, and Field Controls note) using shared CSS tokens.
- Palette: aged manila paper (`#D8C49A`) with subtle grain, dashed dark-brown inner stitch (`#8A6F4D`), brass corner rivets (`#C9A46A`), raised cream paper keys (`#EADBB8`, hover `#F3E7C8`), dark ink (`#2B2118`) text/icons/outlines, muted ink (`#5B4735`) group labels, disabled text (`#B9A57C`), and muted stamp red (`#8E2F25` for small markers only).
- Physical layering (CSS-only: layered box-shadows, gradients, and SVG filters; no external images or heavy UI libraries): inner bevel highlights, thin dashed dark-brown borders inside deck padding, brass corner rivets, curled paper shadows, and raised cream keys that lift on hover (`1–2px`) and sink `2px` when pressed; disabled buttons look dim and flat; active toggle buttons (`Grid` when grid is on, `Size` when panel is open, `Fullscreen` when active) use solid dark ink `#2B2118` fill with `#EADBB8` cream text/icons and a small `#8E2F25` marker.
- Toolbar and Field Controls share the same paper surface and key style.
- Components: pinned dossier tab at top-left (`~-1deg` rotation); paper bottom control deck with inline group labels (`[VIEW] ... | [BOARD] ... | [TOOLS] ...`), `#8A6F4D` dividers, zero scrollbars on the toolbar, and fixed `#2B2118`/`#EADBB8` hover+focus tooltips positioned `12px` above the deck showing real shortcuts only; sliding right Size panel (`200–300ms` transform/opacity) with stacked index-card presets; brass live-size drag badge; and a matching paper Field Controls note (`1366px+`) with equal-width single-line cream key-caps and `Caveat` dark-ink action words.
- Fonts (bundled locally with `@fontsource`, zero external links): `"Oswald"` (bold, uppercase, letter-spaced) for headings and button labels; `"Barlow Condensed"` for numbers, tooltips, and small labels; `"Caveat"` reserved strictly for the Field Controls action words/title.
- Accessibility & layout: `>= 4.5:1` text contrast, reachable controls with `aria-label`s and closable Size panel at `375px`, `2px` dark-ink `focus-visible` outlines (`2px` offset), animations on `transform` and `opacity` only while respecting `prefers-reduced-motion`.
- Theme changes must not touch the 3D scene.

### Spacing rules
- No scrollbars on the toolbar at any screen size; max deck width `calc(100vw - 24px)`.
- Control deck (`>= 800px`): single row, `12px` vertical / `20px` horizontal padding, centered `20px` above bottom edge, `10px` button gap, `20px` group gap with centered divider, inline `12px` Barlow Condensed group labels (button text shown at `>= 1024px`).
- Buttons & labels: `44px` minimum height (`44×44px` icon-only; `16px` horizontal padding with text), `20px` icons, `14px` Oswald labels (`0.08em` tracking); active marker sits clear below button text.
- Tablet & mobile (`< 800px`, including `375px` & `768px`): hide group/button text labels, keep icon-only buttons `>= 40px`, and wrap onto a centered second row with `flex-wrap` (never horizontal scrolling, `<= ~15%` screen height).
- Help note & dossier badge: `13px` board size text with generous dossier padding; paper Field Controls note (`>= 1366px`, `>= 24px` clear of deck) uses equal-width `white-space: nowrap` key-caps with `8px` row / `12px` column gaps.
- Size panel: `10px` gaps, `44px` minimum buttons, and minimum `14px` labels.

## Work process
1. Read the existing code before changing it.
2. Write a short plan and wait for approval.
3. Make small changes, one feature at a time.
4. Run `npm run build` after every change (plus type checks and tests).
5. Test in the browser with mouse and touch. If browser testing fails, say so and give the user a manual checklist.
6. Report what changed, what was tested and what is still broken.

## Definition of done
- No TypeScript or console errors.
- Resizing works from all 4 edges and all 4 corners.
- Size is still correct after page reload.
- Smooth on a normal laptop (target 60 FPS).

## Do not
- Do not build features outside the current step.
- Do not put secret keys in frontend code or commit them.
- Do not delete user data or files without asking.
- Do not say something works unless you tested it.
