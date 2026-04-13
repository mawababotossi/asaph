# Design System Inspired by Logic Pro

## 1. Visual Theme & Atmosphere

Logic Pro's interface is a professional recording studio compressed into pixels — dark, focused, and ruthlessly functional. The entire workspace is built on a near-black canvas (`#1e1e1e`) that deliberately evokes the dimmed lighting of a mixing console at midnight, where only the essential controls glow. Where consumer music apps lean into playful colors and friendly shapes, Logic Pro radiates technical precision with magenta waveforms that pop like neon signs against the void.

The defining visual gesture is the **magenta audio waveform** (`#d946ef` to `#c026d3`) — an unmistakable saturated purple-pink that dominates the arrangement view. These waveforms aren't just visualizations; they're the primary visual content, glowing with an almost radioactive intensity against the dark workspace. Combined with the compact SF Pro typography at small sizes (10-12px) and minimal chrome, the interface communicates "pro audio tool" rather than "creative playground."

What makes Logic Pro's design truly distinctive is its **information density without chaos**. Every pixel serves a purpose: track headers pack mute/solo/record buttons vertically; the timeline grid uses subtle gray lines that disappear when you're not looking for them; transport controls use iconography so refined they're recognizable at tiny sizes. The dark palette eliminates visual noise — your eyes go straight to the waveforms, the playhead, the meters that matter.

The color accents are sparse but purposeful: orange record buttons (`#ff6b35`), green for armed/ready states (`#10b981`), yellow level meters (`#fbbf24`), and those signature magenta waveforms. No decoration, no gradients for style — every color is functional. The interface uses flat surfaces with minimal shadows, creating depth entirely through **tone-on-tone layering** (near-black `#1e1e1e` backgrounds, charcoal `#2a2a2a` panels, steel `#3a3a3a` controls).

**Key Characteristics:**
- Near-black workspace (`#1e1e1e`) — studio darkness as UI foundation
- Magenta audio waveforms (`#d946ef`) — the singular visual signature
- SF Pro at small sizes (10-12px) — information-dense typography
- Minimal border-radius (0-3px) — angular, utilitarian geometry
- Functional color accents: orange record (`#ff6b35`), green armed (`#10b981`), yellow meters (`#fbbf24`)
- Flat surfaces with tone-on-tone depth — no decorative shadows
- Icon-driven UI with minimal text labels
- Extreme information density — every pixel working

## 2. Color Palette & Roles

### Primary Brand & Accent
- **Magenta Waveform** (`#d946ef`): Primary audio visualization color, the Logic Pro signature
- **Magenta Deep** (`#c026d3`): Darker waveform variant, selected/emphasized audio regions
- **Purple Dark** (`#a21caf`): Waveform shadow/inactive state

### Functional Accents
- **Record Orange** (`#ff6b35`): Record buttons, record-armed indicator, destructive actions
- **Armed Green** (`#10b981`): Track armed/ready state, enabled features
- **Level Yellow** (`#fbbf24`): Audio level meters, warning states
- **Transport Blue** (`#3b82f6`): Transport controls, selected items
- **Mute Gray** (`#6b7280`): Muted tracks, disabled states

### Surface & Background
- **Studio Black** (`#1e1e1e`): Primary workspace background — the darkest surface
- **Panel Charcoal** (`#2a2a2a`): Track headers, side panels, inspector areas
- **Control Steel** (`#3a3a3a`): Button backgrounds, faders, control surfaces
- **Divider Dark** (`#404040`): Panel borders, separators, subtle divisions
- **Elevated Surface** (`#4a4a4a`): Hover states, raised elements

### Text & Icons
- **Pure White** (`#ffffff`): Primary text, active labels, important information
- **Silver** (`#d1d5db`): Secondary text, track names, parameter labels
- **Slate** (`#9ca3af`): Tertiary text, time values, metadata
- **Muted Gray** (`#6b7280`): Disabled text, inactive elements
- **Grid Lines** (`#2d2d2d`): Timeline grid, subtle structural lines

### Gradient System
- **Meter Gradients**: Yellow to orange to red for audio level visualization
- **Waveform Gradients**: Subtle vertical gradients on waveforms for depth (magenta to dark magenta)
- **Otherwise flat**: No decorative gradients — depth through solid tone-on-tone layering

## 3. Typography Rules

### Font Family
- **UI Primary**: `SF Pro`, fallback: `-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif`
- **Display**: `SF Pro Display`, same fallback stack
- **Mono**: `SF Mono`, fallback: `Menlo, Monaco, Consolas, monospace`

*Note: Logic Pro uses Apple's SF Pro exclusively — the system font optimized for macOS UI at small sizes.*

### Hierarchy

| Role | Font | Size | Weight | Line Height | Letter Spacing | Notes |
|------|------|------|--------|-------------|----------------|-------|
| Track Name | SF Pro | 12px (0.75rem) | 500 | 1.20 (tight) | normal | Track headers, channel names |
| Parameter Label | SF Pro | 11px (0.69rem) | 400 | 1.15 (tight) | normal | Control labels, menu items |
| Time Display | SF Mono | 11px (0.69rem) | 500 | 1.00 | normal | Timecode, bar/beat counters |
| Button Text | SF Pro | 10px (0.63rem) | 500 | 1.00 | normal | Small button labels |
| Icon Label | SF Pro | 9px (0.56rem) | 400 | 1.00 | 0.05px | Tiny labels under icons |
| Tooltip | SF Pro | 11px (0.69rem) | 400 | 1.30 | normal | Hover tooltips |
| Inspector Title | SF Pro | 12px (0.75rem) | 600 | 1.20 | -0.1px | Inspector section headers |
| Value Display | SF Mono | 10px (0.63rem) | 500 | 1.00 | normal | Numeric parameter values |

### Principles
- **Small and dense**: The entire UI operates at 9-12px — maximizing workspace for audio content. SF Pro is specifically designed for legibility at these tiny sizes.
- **Medium weight default**: Weight 500 (medium) is the baseline for most text — creating enough contrast against dark backgrounds without being heavy.
- **Mono for numbers**: All numeric displays (timecode, BPM, bar numbers, parameter values) use SF Mono for alignment and precision.
- **Tight line-heights**: 1.00–1.20 throughout — vertical compression to fit maximum information.
- **Minimal tracking**: Only slight positive letter-spacing on the smallest text (9px icon labels) for legibility.
- **Icon-first UI**: Most controls are icon-only, with text labels as secondary or hidden until hover.

## 4. Component Stylings

### Buttons

**Transport Controls (Play/Stop/Record)**
- Background: Control Steel (`#3a3a3a`)
- Icon: Pure White (`#ffffff`)
- Size: 24x24px circular or 32x18px rounded rectangle
- Radius: 3px for rectangles, 50% for circular
- Active state: Record Orange (`#ff6b35`) background for record button
- Hover: Elevated Surface (`#4a4a4a`)

**Track Control Buttons (Mute/Solo/Record Arm)**
- Background: transparent or Control Steel (`#3a3a3a`)
- Size: 16x16px compact squares
- Radius: 2px (minimal rounding)
- Active Mute: Mute Gray (`#6b7280`) with diagonal line icon
- Active Solo: Level Yellow (`#fbbf24`) background
- Active Record Arm: Record Orange (`#ff6b35`) background
- Inactive: no background, white/gray icon at 40% opacity

**Menu Buttons**
- Background: Panel Charcoal (`#2a2a2a`)
- Text: Silver (`#d1d5db`)
- Size: height 20px, variable width
- Radius: 3px
- Border: 1px solid Divider Dark (`#404040`)
- Hover: subtle brightness increase

### Track Headers
- Background: Panel Charcoal (`#2a2a2a`)
- Width: ~180px fixed
- Border: 1px solid Divider Dark (`#404040`) on right edge
- Internal padding: 4px vertical, 6px horizontal (very compact)
- Track name: 12px SF Pro weight 500, Silver color
- Control buttons: stacked vertically with 2px spacing
- Fader: horizontal slider, 60px wide, green indicator

### Waveforms & Audio Regions
- Fill: Magenta Waveform (`#d946ef`) with vertical gradient to Magenta Deep (`#c026d3`)
- Selected: brighter magenta, slight glow effect
- Opacity: ~85% to allow grid visibility
- Border: 1px solid Purple Dark (`#a21caf`) for region boundaries
- Peak indicators: bright white dots at transient peaks
- Background: transparent (shows grid)

### Timeline & Grid
- Background: Studio Black (`#1e1e1e`)
- Grid lines: Grid Lines (`#2d2d2d`) — barely visible, 1px solid
- Beat divisions: slightly brighter grid lines every 4 beats
- Bar numbers: 11px SF Mono, Slate color, positioned above timeline
- Playhead: thin 2px vertical line, Transport Blue (`#3b82f6`)
- Loop region: yellow tint overlay at 10% opacity

### Faders & Sliders
- Track: Control Steel (`#3a3a3a`), 3px height for horizontal faders
- Thumb: small rectangle (8x12px), Elevated Surface (`#4a4a4a`)
- Active/filled portion: Armed Green (`#10b981`) from start to thumb position
- Hover: thumb brightens to Silver
- Labels: 10px SF Mono below slider showing dB value

### Level Meters
- Background: Control Steel (`#3a3a3a`)
- Gradient fill: Level Yellow (`#fbbf24`) to Record Orange (`#ff6b35`) to red (`#ef4444`) at peaks
- Orientation: vertical bars, 6px wide
- Peak hold indicator: small white line at highest recent level
- Clipping indicator: red square at top when >0dB

### Inputs & Forms
- Background: Control Steel (`#3a3a3a`)
- Text: Pure White (`#ffffff`)
- Border: 1px solid Divider Dark (`#404040`)
- Radius: 3px
- Focus: 1px Transport Blue (`#3b82f6`) border, no glow
- Padding: 4px 6px (very compact)
- Font: 11px SF Pro weight 400

### Navigation & Toolbar
- Background: Panel Charcoal (`#2a2a2a`)
- Height: 44px top toolbar
- Icons: 16x16px, Pure White at 80% opacity
- Active icon: 100% opacity + Transport Blue underline
- Dividers: 1px Divider Dark vertical lines between sections
- Dropdowns: small chevron indicators

### Distinctive Components

**Arrange Window (Timeline View)**
- The primary workspace with magenta waveforms
- Horizontal track lanes with infinite scroll
- Zoom controls affect both time (horizontal) and track height (vertical)
- Snap-to-grid behavior with visual feedback

**Piano Roll / Editor Windows**
- Black background with white MIDI notes (rectangles)
- Velocity indicated by color intensity
- Grid with piano keyboard on left side

**Channel EQ Display**
- Spectrum analyzer with green frequency curve
- Interactive nodes for EQ bands
- Dark background with subtle grid

## 5. Layout Principles

### Spacing System
- Base unit: 4px
- Scale: 2px, 4px, 6px, 8px, 12px, 16px, 24px, 32px
- **Note**: Logic Pro uses extremely tight spacing throughout — 2-4px is the norm for component separation

### Grid & Container
- **Track list**: Fixed ~180px width sidebar on left
- **Arrange area**: Fluid width, infinite horizontal scroll
- **Inspector**: Collapsible ~280px sidebar on right
- **Transport bar**: Full-width 44px top bar
- **Timeline ruler**: 28px height horizontal strip above arrange area
- **No maximum width**: Professional tools don't constrain canvas size

### Whitespace Philosophy
- **Studio efficiency**: Logic Pro uses minimal whitespace — every pixel is workspace or control. The philosophy is "maximize audio content, minimize chrome."
- **Compressed controls**: Buttons and labels pack tightly (2-4px gaps) because pro users know where everything is — discoverability through muscle memory, not spacing.
- **Grid as whitespace**: The arrange area's grid lines (subtle 1px in `#2d2d2d`) provide visual rhythm without dedicated spacing.

### Border Radius Scale
- Minimal (2px): Small buttons, track controls
- Subtle (3px): Standard buttons, inputs, panels
- None (0px): Timeline grid, waveform regions, track headers
- Circular (50%): Transport play button, round indicators
- **Overall**: Logic Pro is aggressively rectilinear — radius is functional (clickability/grabbability), never decorative

## 6. Depth & Elevation

| Level | Treatment | Use |
|-------|-----------|-----|
| Workspace (Level 0) | Studio Black (`#1e1e1e`), no shadow | Timeline background, main canvas |
| Panel (Level 1) | Panel Charcoal (`#2a2a2a`), no shadow | Track headers, inspector, toolbars |
| Control (Level 2) | Control Steel (`#3a3a3a`), no shadow | Buttons, faders, input fields |
| Elevated (Level 3) | Elevated Surface (`#4a4a4a`), no shadow | Hover states, pressed buttons |
| Overlay (Level 4) | Panel Charcoal with `rgba(0,0,0,0.6)` backdrop blur | Modal dialogs, floating windows |

**Shadow Philosophy**: Logic Pro uses **zero decorative shadows**. Depth is communicated entirely through tone-on-tone layering — progressively lighter shades of gray create the perception of elevation without any blur or offset shadows. The darkest surface (Studio Black `#1e1e1e`) is the "deepest" — the infinite workspace. Each layer above is slightly lighter, culminating in hover states at `#4a4a4a`. This creates a subtle but clear hierarchy: background → panel → control → elevated.

The waveforms themselves are the only elements with visual "lift" — achieved through their saturated magenta color against the dark void, not through shadows. A 1px border on region boundaries provides tactile separation.

### Decorative Depth
- **Color separation**: The magenta waveforms (`#d946ef`) create depth through chromatic contrast — they appear to float above the dark canvas purely due to saturation difference
- **Gradient waveforms**: Subtle vertical gradients within waveforms (magenta to deep magenta) suggest three-dimensionality
- **Grid recession**: The extremely subtle grid lines (`#2d2d2d`) recede visually, making the timeline feel infinite
- **Peak highlights**: Bright white dots on transient peaks create micro-depth moments

## 7. Do's and Don'ts

### Do
- Use Studio Black (`#1e1e1e`) as the primary background — the dark canvas IS the Logic Pro identity
- Use SF Pro at 10-12px for all UI text — the tiny, dense type is essential to the pro aesthetic
- Reserve magenta (`#d946ef`) for audio waveforms ONLY — it's the singular visual signature
- Use tone-on-tone layering (`#1e1e1e` → `#2a2a2a` → `#3a3a3a`) for depth instead of shadows
- Keep border-radius minimal (0-3px) — the interface is utilitarian and angular
- Use functional colors sparingly: orange for record, green for armed, yellow for levels
- Pack controls tightly (2-4px spacing) — information density is a feature, not a bug
- Use icons first, text labels second — visual recognition over reading
- Keep all shadows flat — no blur, no offset, no decoration

### Don't
- Don't use magenta for anything except audio waveforms — it's sacred
- Don't add decorative shadows or glows — depth comes from tone-on-tone contrast only
- Don't increase spacing for "breathing room" — Logic Pro intentionally compresses UI
- Don't use rounded corners beyond 3px — the aesthetic is angular and precise
- Don't lighten the background beyond `#1e1e1e` — the darkness is core to the identity
- Don't use gradients decoratively — only functional (meters, waveform depth)
- Don't enlarge text beyond 12px except for rare display cases — small type is the norm
- Don't introduce saturated colors beyond the defined functional palette
- Don't hide controls in progressive disclosure — pros want everything visible at once

## 8. Responsive Behavior

### Breakpoints
*Note: As a desktop-only professional application, Logic Pro doesn't have mobile breakpoints. However, it does respond to window size:*

| Name | Width | Key Changes |
|------|-------|-------------|
| Minimum | <1024px | Compact view, inspector auto-collapses, simplified transport |
| Standard | 1024-1440px | Default layout, all panels visible |
| Large | 1440-1920px | Wider track list optional, more timeline visible |
| Ultra-wide | >1920px | Maximum timeline zoom-out, dual inspector panels |

### Window Resizing
- **Track list**: Can be resized by dragging divider, 120-300px range
- **Inspector**: Collapsible via button, 0px or 280px (binary state)
- **Timeline**: Fluid — takes all remaining horizontal space
- **Track height**: User-controllable, 24px minimum to 200px maximum per track
- **Zoom**: Independent horizontal (time) and vertical (track height) zoom

### Touch Targets
*Logic Pro is mouse/trackpad-optimized, not touch-optimized:*
- Minimum button size: 16x16px (smaller than mobile touch guidelines)
- Fader thumbs: 8x12px (requires precision input)
- Track headers: 20px height per track (tight vertical stacking)
- Double-click zones: common interaction pattern (select region, edit name, etc.)

### Collapsing Strategy
- **Inspector**: Binary collapse (visible/hidden)
- **Track list**: Width adjustable via drag, can't hide completely
- **Transport**: Simplifies to essential play/stop/record at narrow widths
- **Toolbar icons**: No text labels collapse (icons-only always)
- **Track lanes**: Vertical scroll when track count exceeds window height

### Image Behavior
- **Waveforms**: Render at appropriate zoom level — more detail when zoomed in
- **Plugin UIs**: Fixed-size windows (skeumorphic hardware emulations don't resize)
- **Album art**: Scales proportionally when shown in inspector

## 9. Agent Prompt Guide

### Quick Color Reference
- Background: Studio Black (`#1e1e1e`)
- Panel: Panel Charcoal (`#2a2a2a`)
- Control: Control Steel (`#3a3a3a`)
- Text: Pure White (`#ffffff`), Silver (`#d1d5db`), Slate (`#9ca3af`)
- Waveform: Magenta (`#d946ef`)
- Record: Record Orange (`#ff6b35`)
- Armed: Armed Green (`#10b981`)
- Level: Level Yellow (`#fbbf24`)
- Transport: Transport Blue (`#3b82f6`)

### Example Component Prompts
- "Create a track header: Panel Charcoal (#2a2a2a) background, 180px wide, 1px Divider Dark (#404040) right border. Track name at 12px SF Pro weight 500, Silver color. Include three 16x16px buttons (Mute, Solo, Record Arm) stacked vertically with 2px spacing. Radius 2px on buttons."
- "Design audio waveform: Fill with Magenta (#d946ef) with vertical gradient to Magenta Deep (#c026d3). 1px border in Purple Dark (#a21caf). Opacity 85%. Display on Studio Black (#1e1e1e) background with subtle Grid Lines (#2d2d2d) visible underneath."
- "Build transport controls: 44px height bar, Panel Charcoal (#2a2a2a) background. Circular play button (24x24px, 50% radius, Control Steel background, white play icon). Record button in Record Orange (#ff6b35). Icons at 16x16px, Pure White. Space with 8px gaps."
- "Create level meter: 6px wide vertical bar, Control Steel (#3a3a3a) background. Gradient fill from Level Yellow (#fbbf24) to Record Orange (#ff6b35) to red (#ef4444). Small white peak hold indicator. No shadows."
- "Design timeline grid: Studio Black (#1e1e1e) background. 1px Grid Lines (#2d2d2d) every beat, slightly brighter every 4 beats. Bar numbers in 11px SF Mono, Slate color. Playhead as 2px Transport Blue (#3b82f6) vertical line."

### Iteration Guide
1. Start dark — Studio Black (#1e1e1e) is the foundation, everything builds up from there
2. Magenta waveforms are the hero — reserve magenta exclusively for audio visualization
3. Tone-on-tone depth — #1e1e1e → #2a2a2a → #3a3a3a → #4a4a4a creates elevation without shadows
4. Small type everywhere — 10-12px SF Pro is the norm, not the exception
5. Minimal radius — 0-3px maximum, the aesthetic is angular and precise
6. Functional color only — orange (record), green (armed), yellow (levels), blue (transport)
7. Information density — pack controls tight (2-4px spacing), maximize workspace
8. Icons over text — use visual symbols, text labels are secondary
