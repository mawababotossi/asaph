# Design System: Asaph "Spiritual Brutalism"

## 1. Visual Theme & Atmosphere

Asaph's interface is a sacred instrument reimagined for the digital age — where the warm patina of a church organ meets the precision of a modern mixing console. The design operates on a foundation of rich earth tones (`#1a1512`, `#2a221c`) that deliberately evoke aged wood and weathered bronze rather than the cold blacks of typical audio software. Where other DAWs scream "technology," Asaph whispers "sanctuary."

The defining typographic gesture is **Crimson Pro** — a high-contrast serif with calligraphic details, used at generous sizes (32-48px) for section headings with tight line-height (1.15). This creates a liturgical gravity, as if each section title were inscribed rather than typed. The contrast between the ornate serif headlines and the clean, functional **IBM Plex Sans** body creates a visual dialogue between the sacred and the practical — beauty in service of function.

What makes Asaph distinctive is its **organic color palette with metallic accents**. The primary accent is **Burnished Gold** (`#d4a574`) — not the bright yellow-gold of consumer apps, but the warm, aged gold of altar candlesticks. This appears on active faders, selected stems, and focus states, creating moments of light in the darkness like candles in a cathedral. Secondary accents include **Ember Orange** (`#e8927c`) for playback/recording states and **Sage Green** (`#7a9b76`) for waveform visualizations.

The interface breathes through **generous asymmetric spacing** and **subtle texture overlays**. A fine grain noise (`opacity: 0.03`) sits atop all dark surfaces, evoking the texture of aged paper or worn wood. Shadows are warm-toned and multi-layered, never using pure black — instead building depth through `rgba(26,21,18,0.3)` tints that harmonize with the earth-tone palette. Border-radius values are intentionally varied (6px for controls, 12px for cards, 24px for featured elements) — organic irregularity rather than systematic precision.

**Key Characteristics:**
- Earth-tone foundation: Deep Walnut (`#1a1512`), Warm Clay (`#2a221c`), Stone (`#3a302a`)
- Crimson Pro serif (32-48px) for liturgical headline gravitas
- IBM Plex Sans for clean, functional body and UI text
- Burnished Gold (`#d4a574`) as primary accent — aged metallic warmth
- Ember Orange (`#e8927c`) for active/recording states
- Sage Green (`#7a9b76`) for waveform visualization
- Organic border-radius variation (6px, 12px, 24px) — no systematic scale
- Subtle grain texture (`opacity: 0.03`) on all dark surfaces
- Warm-toned shadows using earth-tone rgba, never pure black
- Asymmetric layouts with intentional breathing room

## 2. Color Palette & Roles

### Primary Brand & Accent
- **Burnished Gold** (`#d4a574`): Primary interactive accent, active faders, selected stems, focus rings
- **Gold Highlight** (`#e0b685`): Hover states, emphasized gold elements
- **Gold Deep** (`#c89563`): Pressed states, darker gold variant

### Secondary Accents
- **Ember Orange** (`#e8927c`): Recording indicator, playback state, destructive actions
- **Ember Light** (`#f5a58d`): Hover variant of ember
- **Sage Green** (`#7a9b76`): Waveform fill color, stem visualization, success states
- **Sage Bright** (`#8fb087`): Active waveform, playing stem emphasis
- **Sage Dark** (`#6a8566`): Inactive waveform, muted stems

### Surface & Background
- **Deep Walnut** (`#1a1512`): Primary page background, deepest surface
- **Warm Clay** (`#2a221c`): Elevated panels, mixer chassis, sidebar backgrounds
- **Stone** (`#3a302a`): Card surfaces, control backgrounds, medium elevation
- **Umber** (`#4a3d35`): Hover states, raised elements, highest elevation
- **Parchment** (`#f5ede4`): Light text on dark, reading content, tooltips

### Text Hierarchy
- **Parchment** (`#f5ede4`): Primary text on dark surfaces — warm off-white
- **Sand Light** (`#e8ddd0`): Secondary text, descriptions, metadata
- **Sand** (`#d4c4b0`): Tertiary text, de-emphasized labels
- **Sepia** (`#9a8a7a`): Disabled text, very subtle information
- **Charcoal Warm** (`#2d2520`): Text on light surfaces (rare usage)

### Borders & Dividers
- **Bronze Border** (`#564a3f`): Standard borders, panel separations
- **Bronze Light** (`#6a5d50`): Prominent borders, emphasized divisions
- **Bronze Dark** (`#453a31`): Subtle borders, grid lines

### Shadows & Overlays
- **Shadow Warm** (`rgba(26,21,18,0.3)`): Standard shadow layer
- **Shadow Deep** (`rgba(26,21,18,0.5)`): Strong shadow, modals
- **Shadow Soft** (`rgba(26,21,18,0.15)`): Hover elevation, subtle lift
- **Overlay Dark** (`rgba(26,21,18,0.7)`): Modal backdrops, overlays
- **Grain Overlay** (`rgba(255,255,255,0.03)`): Texture noise on dark surfaces

### Gradient System
- **Waveform Gradient**: Vertical gradient from Sage Bright (`#8fb087`) at top to Sage Dark (`#6a8566`) at bottom — creates organic depth
- **Gold Glow**: Radial gradient from Burnished Gold to transparent for focus halos
- **Panel Gradient**: Subtle vertical gradient on Warm Clay panels (5% brightness shift) — mimics natural lighting
- **No decorative gradients**: All gradients serve functional or atmospheric purpose

## 3. Typography Rules

### Font Family
- **Display Serif**: `'Crimson Pro', 'Crimson Text', Georgia, serif`
- **Body Sans**: `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
- **Mono Code**: `'JetBrains Mono', 'Fira Code', 'SF Mono', Consolas, monospace`

*Crimson Pro: High-contrast serif with calligraphic details, optimized for both display and text sizes. IBM Plex Sans: Geometric sans with warm, humanist touches. JetBrains Mono: Code font with excellent ligature support.*

### Hierarchy

| Role | Font | Size | Weight | Line Height | Letter Spacing | Notes |
|------|------|------|--------|-------------|----------------|-------|
| Section Heading | Crimson Pro | 48px (3rem) | 600 | 1.15 (tight) | -0.02em | Major sections, liturgical presence |
| Feature Title | Crimson Pro | 36px (2.25rem) | 600 | 1.20 (tight) | -0.01em | Card titles, modal headers |
| Sub-heading | Crimson Pro | 28px (1.75rem) | 500 | 1.25 | normal | Section subdivisions |
| Component Label | Crimson Pro | 20px (1.25rem) | 500 | 1.30 | normal | Button labels with gravitas |
| Body Large | IBM Plex Sans | 18px (1.125rem) | 400 | 1.60 (relaxed) | normal | Intro paragraphs, important content |
| Body Standard | IBM Plex Sans | 16px (1rem) | 400 | 1.60 (relaxed) | normal | Standard body, descriptions |
| UI Medium | IBM Plex Sans | 15px (0.94rem) | 500 | 1.40 | normal | Navigation, emphasized UI |
| UI Small | IBM Plex Sans | 14px (0.875rem) | 400 | 1.40 | normal | Compact UI, metadata |
| Caption | IBM Plex Sans | 13px (0.81rem) | 400 | 1.45 | 0.01em | Captions, helper text |
| Label | IBM Plex Sans | 12px (0.75rem) | 500 | 1.35 | 0.03em | Small labels, badges |
| Code Inline | JetBrains Mono | 15px (0.94rem) | 400 | 1.50 | normal | Inline code, technical values |
| Time Display | JetBrains Mono | 16px (1rem) | 500 | 1.00 | normal | Timecode, bar/beat counters |

### Principles
- **Serif for meaning, sans for function**: Crimson Pro carries all content with emotional weight (section titles, feature names). IBM Plex Sans handles utilitarian UI (buttons, labels, body text).
- **Generous line-heights for reading**: Body text uses 1.60 line-height — creating a contemplative reading pace rather than scanning efficiency.
- **Tight serif headings**: Display text at 1.15-1.25 line-height — the serifs need proximity to create rhythm. This creates a "inscribed" feeling.
- **Negative tracking on large serifs**: -0.02em to -0.01em on display sizes — brings letters into intimate relationship.
- **Medium weight for UI**: IBM Plex Sans at weight 500 for emphasized UI text — enough weight to feel present against dark backgrounds.
- **Mono for precision**: All time-based values, technical parameters, and numeric displays use JetBrains Mono for alignment and clarity.

## 4. Component Stylings

### Buttons

**Primary Gold**
- Background: Burnished Gold (`#d4a574`)
- Text: Deep Walnut (`#1a1512`)
- Font: IBM Plex Sans 15px weight 500
- Padding: 12px 24px
- Radius: 12px (organic rounding)
- Shadow: `0 4px 12px rgba(212,165,116,0.3)` — gold glow
- Hover: background shifts to Gold Highlight (`#e0b685`), shadow intensifies
- Active: background to Gold Deep (`#c89563`), scale(0.98)

**Secondary Stone**
- Background: Stone (`#3a302a`)
- Text: Parchment (`#f5ede4`)
- Font: IBM Plex Sans 15px weight 500
- Padding: 12px 24px
- Radius: 12px
- Border: 1px solid Bronze Border (`#564a3f`)
- Shadow: `0 2px 8px rgba(26,21,18,0.2)`
- Hover: background to Umber (`#4a3d35`), border to Bronze Light

**Ghost Ember**
- Background: transparent
- Text: Ember Orange (`#e8927c`)
- Font: IBM Plex Sans 15px weight 400
- Padding: 12px 20px
- Radius: 6px (subtle)
- Border: 1px solid Ember Orange
- Hover: background `rgba(232,146,124,0.1)`, text to Ember Light

**Icon Button (Transport Controls)**
- Background: Stone (`#3a302a`)
- Icon: Parchment (`#f5ede4`)
- Size: 44x44px square or circular (50% radius)
- Hover: background to Umber, icon to Burnished Gold
- Active (Playing): background Burnished Gold, icon Deep Walnut

### Faders & Sliders

**Stem Volume Fader**
- Track: Warm Clay (`#2a221c`), 6px height (horizontal)
- Track border: 1px solid Bronze Dark (`#453a31`)
- Filled portion: Burnished Gold (`#d4a574`) gradient to Gold Deep (`#c89563`)
- Thumb: 16px circle, Stone (`#3a302a`) with gold border
- Thumb shadow: `0 2px 8px rgba(212,165,116,0.4)`
- Label: 12px JetBrains Mono, Sand color, shows dB value
- Hover: thumb scales to 18px, gold border brightens

**Pan Knob**
- Circle: 48px diameter
- Background: radial gradient from Stone to Warm Clay
- Indicator line: 2px Burnished Gold from center to edge
- Center dot: 6px gold circle
- Rotation: -135deg to +135deg
- Shadow: inset `0 2px 4px rgba(0,0,0,0.3)`
- Hover: gold indicator brightens, subtle outer glow

### Cards & Containers

**Song Card (Library)**
- Background: Stone (`#3a302a`) with grain overlay
- Border: 1px solid Bronze Border (`#564a3f`)
- Radius: 16px (warm, organic)
- Padding: 20px
- Shadow: `0 4px 16px rgba(26,21,18,0.25)`
- Hover: background to Umber, shadow deepens, subtle lift (-2px translate)
- Title: 20px Crimson Pro weight 500, Parchment color
- Metadata: 13px IBM Plex Sans, Sand color

**Mixer Channel Strip**
- Background: Warm Clay (`#2a221c`)
- Width: 80px fixed
- Border: 1px solid Bronze Border on right edge
- Internal padding: 8px
- Controls stacked vertically: pan knob, fader, mute/solo buttons
- Label area at top: stem name in 13px IBM Plex Sans weight 500

**Waveform Container**
- Background: Deep Walnut (`#1a1512`) with subtle grid
- Grid lines: Bronze Dark (`#453a31`) at 1px, every beat
- Waveform fill: Sage Green (`#7a9b76`) with vertical gradient
- Active waveform: Sage Bright (`#8fb087`)
- Muted waveform: Sage Dark (`#6a8566`) at 40% opacity
- Selection overlay: Burnished Gold at 15% opacity
- Playhead: 2px vertical line, Burnished Gold with glow

### Inputs & Forms

**Text Input**
- Background: Stone (`#3a302a`)
- Text: Parchment (`#f5ede4`)
- Font: IBM Plex Sans 16px weight 400
- Border: 1px solid Bronze Border (`#564a3f`)
- Radius: 8px
- Padding: 10px 14px
- Focus: border to Burnished Gold, 2px gold ring (`0 0 0 2px rgba(212,165,116,0.3)`)
- Placeholder: Sand (`#d4c4b0`)

**Dropdown / Select**
- Same as text input
- Chevron icon: Parchment color, 16px
- Options menu: Stone background, Bronze Light border, 12px radius
- Option hover: Umber background
- Selected option: Burnished Gold text

### Navigation & Layout

**Sidebar (Track List)**
- Background: Warm Clay (`#2a221c`) with grain texture
- Width: 280px (resizable)
- Border: 1px solid Bronze Border on right
- Track items: 12px vertical padding, Bronze Dark separator between
- Track name: 15px IBM Plex Sans weight 500
- Hover: subtle Umber background

**Top Bar (Transport & Controls)**
- Background: Stone (`#3a302a`)
- Height: 64px
- Border: 1px solid Bronze Border on bottom
- Logo: Asaph wordmark in Crimson Pro, Burnished Gold color
- Transport buttons: 44px icon buttons with 12px spacing
- Time display: 18px JetBrains Mono, Parchment color

**Modal / Dialog**
- Background: Stone (`#3a302a`) with grain
- Border: 2px solid Bronze Light (`#6a5d50`)
- Radius: 20px
- Padding: 32px
- Shadow: `0 16px 48px rgba(26,21,18,0.6)`
- Backdrop: Overlay Dark (`rgba(26,21,18,0.7)`) with blur (12px)
- Title: 28px Crimson Pro weight 500

### Distinctive Components

**Worship Mode Indicator**
- Floating pill in top-right corner
- Background: radial gradient from Burnished Gold (center) to Gold Deep (edge)
- Text: "PRAYER MODE" in 11px IBM Plex Sans weight 600, uppercase
- Icon: small candle/flame icon in Deep Walnut
- Glow: `0 0 24px rgba(212,165,116,0.6)` pulsing animation
- Border: 1px solid Gold Highlight

**Section Transition Cue**
- Overlay banner that slides in from top
- Background: Ember Orange (`#e8927c`) with 90% opacity
- Text: Section name in 36px Crimson Pro weight 600
- Duration: 2s fade-in, hold 3s, 2s fade-out
- Entrance animation: slide + scale(0.95 → 1.0) with ease-out

**Stem Visualization Orb**
- Circular visualization showing stem activity
- Size: 120px diameter
- Background: radial gradient from Sage Bright to Sage Dark
- Audio reactivity: radius pulses with amplitude
- Border: 2px Burnished Gold when selected
- Label: stem name in 14px IBM Plex Sans below orb

## 5. Layout Principles

### Spacing System
- Base unit: 8px
- Scale: 4px, 8px, 12px, 16px, 20px, 24px, 32px, 40px, 48px, 64px, 80px
- **Generous by default**: Asaph uses more whitespace than typical DAWs — breathing room supports contemplative workflow

### Grid & Container
- **Max container width**: 1440px for content areas, centered
- **Sidebar**: 280px track list (resizable 200-400px)
- **Main area**: Fluid, takes remaining space
- **Gutter**: 24px between major sections
- **Panel padding**: 20-32px internal padding on cards/containers
- **Asymmetric layouts**: Some panels intentionally offset (e.g., mixer 60% width, controls 40%)

### Whitespace Philosophy
- **Contemplative pacing**: Sections have generous vertical spacing (48-80px) — creating natural pauses for reflection rather than continuous scrolling.
- **Asymmetric balance**: Not all elements align to a rigid grid — intentional irregularity creates organic rhythm (e.g., a card might be offset 24px from grid for visual interest).
- **Breathing controls**: Critical controls (play, record, stems) have extra space around them — reducing accidental clicks during worship moments.
- **Negative space as design element**: Empty areas are intentional, not "wasted space" — they create focus and calm.

### Border Radius Scale
- Subtle (6px): Small buttons, inputs, minor elements
- Comfortable (12px): Standard buttons, controls, medium cards
- Generous (16px): Song cards, panels, containers
- Warm (20px): Modals, dialogs, featured elements
- Organic (24px): Hero elements, large cards, visual emphasis
- **Varied intentionally**: Unlike systematic design systems, Asaph uses radius variation for organic feel — a 12px button next to a 16px card creates visual interest

## 6. Depth & Elevation

| Level | Treatment | Use |
|-------|-----------|-----|
| Foundation (Level 0) | Deep Walnut (`#1a1512`), grain texture, no shadow | Page background, timeline canvas |
| Panel (Level 1) | Warm Clay (`#2a221c`), grain texture, `0 2px 8px rgba(26,21,18,0.2)` | Sidebars, mixer chassis, containers |
| Card (Level 2) | Stone (`#3a302a`), grain texture, `0 4px 16px rgba(26,21,18,0.25)` | Song cards, settings panels, elevated content |
| Raised (Level 3) | Umber (`#4a3d35`), `0 6px 20px rgba(26,21,18,0.3)` | Hover states, active controls, dragging elements |
| Floating (Level 4) | Stone with 2px Bronze Light border, `0 12px 32px rgba(26,21,18,0.4)` | Dropdowns, tooltips, popovers |
| Modal (Level 5) | Stone with grain, `0 16px 48px rgba(26,21,18,0.6)`, backdrop blur | Dialogs, confirmation modals, overlays |

**Shadow Philosophy**: Asaph uses **warm-toned, multi-layered shadows** that harmonize with the earth palette. Every shadow uses `rgba(26,21,18,...)` — the Deep Walnut color at varying opacities — rather than pure black. This creates shadows that feel like natural lighting in a wooden chapel rather than digital drop-shadows. Shadows are soft (12-48px blur) and often combined with subtle scale transforms (hover → scale(1.02)) to create organic lift.

The grain texture overlay (`rgba(255,255,255,0.03)`) appears on all surfaces, creating a subtle paper-like quality that adds warmth. Focus states use **gold halos** (`0 0 0 2px rgba(212,165,116,0.3)`) instead of hard outlines.

### Decorative Depth
- **Grain texture**: All dark surfaces have a subtle noise overlay — mimics aged paper, weathered wood
- **Vertical gradients on panels**: 5% brightness shift from top to bottom — suggests natural top-down lighting
- **Gold glow on active elements**: Burnished Gold elements emit subtle radial glow — like candlelight
- **Waveform gradients**: Sage waveforms use vertical gradients for three-dimensionality
- **Asymmetric shadows**: Some shadows are slightly offset (2px right, 4px down) rather than perfectly centered — organic imperfection

## 7. Do's and Don'ts

### Do
- Use Deep Walnut (`#1a1512`) as the primary background — the earth tone IS the Asaph identity
- Use Crimson Pro for all content headings — the serif gravitas creates liturgical presence
- Reserve Burnished Gold (`#d4a574`) for interactive states and emphasis — it's the sacred accent
- Apply grain texture (`rgba(255,255,255,0.03)`) to all dark surfaces — the paper-like quality adds warmth
- Use warm-toned shadows (`rgba(26,21,18,...)`) exclusively — never pure black shadows
- Vary border-radius organically (6px, 12px, 16px, 24px) — avoid systematic precision
- Maintain generous line-height (1.60) for body text — contemplative reading pace
- Use Sage Green (`#7a9b76`) for all waveform visualization — the organic green connects to nature
- Apply asymmetric spacing intentionally — not everything aligns to rigid grid
- Add breathing room around critical controls — prevent accidental clicks during worship

### Don't
- Don't use cool grays or blues — the palette is exclusively warm earth tones
- Don't use sans-serif for section headings — Crimson Pro's serif gravitas is essential
- Don't overuse Burnished Gold — it loses sacred quality if everywhere
- Don't skip the grain texture — smooth surfaces feel too digital, not organic
- Don't use pure black (`#000000`) in shadows — always use warm rgba(26,21,18,...)
- Don't apply uniform border-radius — the organic variation is intentional
- Don't compress line-height below 1.40 — the generous spacing supports contemplation
- Don't use bright, saturated colors beyond the defined palette — muted earth tones are core
- Don't align everything to grid — asymmetry creates organic rhythm
- Don't pack controls tightly — Asaph prioritizes calm over efficiency

## 8. Responsive Behavior

### Breakpoints
| Name | Width | Key Changes |
|------|-------|-------------|
| Mobile | <640px | Single column, sidebar becomes bottom drawer, compact transport |
| Tablet | 640-1024px | Sidebar collapsible, mixer becomes horizontal scroll |
| Desktop Small | 1024-1440px | Standard layout, all panels visible |
| Desktop Large | 1440-1920px | Wider track list, more timeline visible, optional dual-column controls |
| Ultra-wide | >1920px | Maximum breathing room, large waveform visualization |

### Touch Targets
- Minimum button size: 44x44px (mobile-friendly)
- Fader thumbs: 16px (mouse), 44px tap area on touch (invisible padding)
- Transport controls: 52px on mobile, 44px on desktop
- Track headers: 56px height minimum on touch devices
- Pan knobs: 48px diameter (desktop), 64px on touch

### Collapsing Strategy
- **Sidebar**: Slides out on mobile, becomes overlay drawer
- **Mixer**: Horizontal scroll on tablet, full grid on desktop
- **Transport bar**: Simplifies to play/stop/record on mobile (other controls in menu)
- **Section headings**: 48px → 36px → 28px progressive scaling
- **Waveforms**: Stack vertically on mobile, horizontal lanes on desktop
- **Modals**: Full-screen on mobile, floating on desktop

### Image Behavior
- **Album art** (if shown): Scales proportionally, maintains aspect ratio
- **Waveforms**: Render at appropriate zoom/resolution for device
- **Icons**: SVG-based, scale cleanly at all sizes
- **Background textures**: CSS-based grain, renders at native resolution

## 9. Agent Prompt Guide

### Quick Color Reference
- Background: Deep Walnut (`#1a1512`)
- Panel: Warm Clay (`#2a221c`)
- Card: Stone (`#3a302a`)
- Elevated: Umber (`#4a3d35`)
- Text: Parchment (`#f5ede4`), Sand Light (`#e8ddd0`)
- Accent Gold: Burnished Gold (`#d4a574`)
- Accent Orange: Ember Orange (`#e8927c`)
- Accent Green: Sage Green (`#7a9b76`)
- Border: Bronze Border (`#564a3f`)
- Shadow: `rgba(26,21,18,0.3)`

### Example Component Prompts
- "Create a primary button: Burnished Gold (#d4a574) background, Deep Walnut (#1a1512) text, 15px IBM Plex Sans weight 500. Padding 12px 24px, radius 12px. Shadow: 0 4px 12px rgba(212,165,116,0.3). Hover: shift to Gold Highlight (#e0b685), intensify glow."
- "Design song card: Stone (#3a302a) background with grain texture overlay (rgba(255,255,255,0.03)). 16px radius, 20px padding. 1px Bronze Border (#564a3f). Shadow: 0 4px 16px rgba(26,21,18,0.25). Title: 20px Crimson Pro weight 500, Parchment color. Metadata: 13px IBM Plex Sans, Sand color."
- "Build waveform view: Deep Walnut (#1a1512) background. Grid lines in Bronze Dark (#453a31), 1px, every beat. Waveform fill: Sage Green (#7a9b76) with vertical gradient to Sage Dark (#6a8566). Playhead: 2px Burnished Gold (#d4a574) vertical line with subtle glow."
- "Create fader: Track in Warm Clay (#2a221c), 6px height, 1px Bronze Dark border. Filled portion: Burnished Gold gradient to Gold Deep. Thumb: 16px circle, Stone background, gold border. Shadow: 0 2px 8px rgba(212,165,116,0.4). Label below: 12px JetBrains Mono, Sand color."
- "Design modal dialog: Stone (#3a302a) background with grain texture. 2px Bronze Light (#6a5d50) border, 20px radius, 32px padding. Shadow: 0 16px 48px rgba(26,21,18,0.6). Backdrop: rgba(26,21,18,0.7) with 12px blur. Title: 28px Crimson Pro weight 500, Parchment color."

### Iteration Guide
1. **Start with earth** — Deep Walnut (#1a1512) foundation, build up through Warm Clay, Stone, Umber
2. **Serif for soul** — Crimson Pro carries meaning and gravitas, IBM Plex Sans for function
3. **Gold is sacred** — Burnished Gold (#d4a574) is the accent of emphasis, use sparingly with intention
4. **Grain everything dark** — rgba(255,255,255,0.03) texture overlay on all dark surfaces for warmth
5. **Warm shadows only** — Use rgba(26,21,18,...) never pure black, shadows harmonize with earth palette
6. **Organic radius** — Vary between 6px, 12px, 16px, 24px for natural irregularity
7. **Breathing room** — 48-80px vertical spacing between sections, generous padding (20-32px)
8. **Sage for waveforms** — Sage Green (#7a9b76) exclusively for audio visualization
9. **Asymmetry intentional** — Not everything aligns perfectly, organic offset creates rhythm
10. **Context over consistency** — Adapt the system to the moment's need, beauty serves worship
