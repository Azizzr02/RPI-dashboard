# SEGULA Dashboard Theme Changes

This update applies a professional SEGULA-inspired dark industrial theme to the BMS CAN-FD dashboard while preserving the existing dashboard features and backend behavior.

## Visual Updates

- Added a SEGULA-themed color system using deep navy, graphite, steel, blue, red, amber, and green operational colors.
- Restyled the dashboard header, telemetry cards, chart panels, monitoring panels, command controls, tables, footer, and analyzer modal.
- Replaced neon-style cyan/purple visual treatments with restrained corporate industrial styling.
- Updated the chart, CAN frame analyzer canvas, timeline, decoded frame table, and protocol map to match the same visual system.
- Improved mobile header behavior so the dashboard title does not overflow on narrow screens.

## Stability And Latency Updates

- Enlarged and stabilized the top status stat cells so values above two digits do not resize the header and cause flicker.
- Added tabular numeric rendering for live stat values.
- Reduced frontend CAN frame batching delay from 100 ms to 16 ms for faster UI updates.
- Started the WebSocket live connection in parallel with REST history loading, so live telemetry and CAN frames can arrive sooner.
- Prevented late REST initialization data from overwriting live telemetry or frames that already arrived from WebSocket.

## Verification

- The frontend production build completes successfully with `npm run build`.
- No API contracts, backend routes, command handlers, telemetry schemas, or dashboard feature behavior were intentionally changed.
