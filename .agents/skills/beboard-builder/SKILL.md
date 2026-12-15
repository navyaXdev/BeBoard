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
2. Pin, move, edit and delete notes and images. Connect pins with strings.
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

## Visual style
Matte dark green surface, chalk texture, bevelled wooden frame, warm top light,
soft shadows on a wall. It should feel like a real physical object.

## UI theme
- Theme: "Detective Game HUD" — physical, layered, tactile detective desk interface.
- Palette: dark leather (`#2A1D14`), brass (`#B08D57`), aged manila paper (`#D8C49A`), dark ink (`#2B2118`), and muted stamp red (`#8E2F25`).
- Physical layering (CSS-only: layered box-shadows, gradients, and SVG filters; no external images or heavy UI libraries): inner bevel highlights, stitched leather edges, brass corner rivets and dividers, curled paper edges, and chunky raised keys that lift on hover (`1–2px`) and sink `2px` when pressed; disabled buttons look dim and flat.
- Components: pinned dossier tab at top-left (`~-1deg` rotation), brass-and-leather bottom control deck grouped into View / Board / Tools with edge-safe hover+focus tooltips showing real shortcuts only, sliding right clipboard Size panel (`200–300ms` transform/opacity) with stacked index-card presets, brass live-size drag badge, and a game-style key-cap controls note.
- Fonts (bundled locally with `@fontsource`, zero external links): `"Oswald"` (bold, uppercase, letter-spaced) for headings and button labels; `"Barlow Condensed"` for numbers, tooltips, and small labels; `"Caveat"` reserved strictly for the handwritten help note.
- Accessibility & layout: minimum `12px` text on mobile, reachable controls and closable Size panel at `375px`, clear brass `focus-visible` outlines, animations on `transform` and `opacity` only while respecting `prefers-reduced-motion`.
- Theme changes must not touch the 3D scene.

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
