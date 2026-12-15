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
- Theme: "Case File" detective desk and aged case-file aesthetic.
- Panels: aged manila paper (`#D8C49A`) with subtle paper grain.
- Text: dark ink (`#2B2118`).
- Toolbar: dark leather (`#2A1D14`) with brass (`#B08D57`) icons and edges, and paper-coloured (`#D8C49A`) labels.
- Accent: muted stamp red (`#8E2F25`), used sparingly.
- Fonts: `"Special Elite"` for headings and `"Courier Prime"` for numbers and labels, bundled locally with `@fontsource` (no external font links).
- Surfaces: no neon, no glow, no glassmorphism; use soft corners of 2px to 4px only.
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
