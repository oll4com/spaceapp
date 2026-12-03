# Open-source UI/UX stack for the apps and prototypes you build

The 21 free repos from the @plusxbt "full UI/UX studio" post (operator nous_msg:b2912a1894a34daca97931bb, plan
clipboard:uY7PO19Wt0Ke). All are MIT, Apache-2.0 or BSD licensed. Use them in the apps, sites and prototypes this pane
builds; pick one component framework per app, never two.

| Need | Repo (npm) | Licence |
|------|------------|---------|
| Whiteboard, wireframes, hand-drawn diagrams | Excalidraw (`@excalidraw/excalidraw`) | MIT |
| Drag-and-drop page / email builder | GrapesJS (`grapesjs`) | BSD-3-Clause |
| One design-token source exported to CSS, iOS, Android | Style Dictionary (`style-dictionary`) | Apache-2.0 |
| Atomic CSS engine (Tailwind-compatible presets) | UnoCSS (`unocss`) | MIT |
| Full React component kit with hooks and forms | Mantine (`@mantine/core`) | MIT |
| Themeable accessible React components | Chakra UI (`@chakra-ui/react`) | MIT |
| Accessible interaction hooks and unstyled components | React Aria (`react-aria`, adobe/react-spectrum) | Apache-2.0 |
| Unstyled accessible primitives | Base UI (`@base-ui/react`, mui/base-ui) | MIT |
| Ready Tailwind component classes and themes | daisyUI (`daisyui`) | MIT |
| Forms and validation | React Hook Form (`react-hook-form`) | MIT |
| Sorting, filtering, grouping tables | TanStack Table (`@tanstack/react-table`) | MIT |
| Virtualised long lists and grids | TanStack Virtual (`@tanstack/react-virtual`) | MIT |
| File uploads (resumable, camera, cloud sources) | Uppy (`@uppy/core` + plugins) | MIT |
| Mobile bottom-sheet drawers | Vaul (`vaul`) | MIT |
| Touch sliders and carousels | Swiper (`swiper`) | MIT |
| Physics-based animation | React Spring (`@react-spring/web`) | MIT |
| Icon set (6 weights) | Phosphor (`@phosphor-icons/react`) | MIT |
| Rich-text editor | Tiptap (`@tiptap/react`) | MIT |
| Node graphs, flow charts, editors | React Flow (`@xyflow/react`) | MIT |
| Component tests the way users use them | Testing Library (`@testing-library/react`) | MIT |
| Performance, accessibility and SEO audit | Lighthouse (`lighthouse`) | Apache-2.0 |

Expo apps: most of these are web (React DOM) libraries; use them in the web export or a web view, and prefer the React Native equivalent in native screens. Lazy-load the heavy ones (Excalidraw, GrapesJS, Tiptap, React Flow) and run a Lighthouse audit before handing an app over.
