# Color Clash: fix the reconnect bug, then redesign the UI

The game works but looks flat and basic. Make it feel like a polished mobile card game. The images in `refs/` are the visual target. Open every one before writing code.

Keep all rules and server behavior from the original build prompt unchanged.

## Step 1: fix this bug first
During a bot game the screen showed "Reconnecting to room..." with the turn timer stuck at 0s, on my turn. Reproduce it, find the root cause (check the socket reconnect, the Durable Object waking from hibernation, and the turn alarm being rescheduled), and fix it. After reconnecting, the client must get a fresh state and a correct timer. Add a test.

## Step 2: redesign
| Image | Screen |
|---|---|
| refs/01-home.png | Home |
| refs/02-lobby.png | Lobby |
| refs/03-table-phone.png | Game, phone (most important) |
| refs/04-draw-stack.png | Facing a draw stack |
| refs/05-color-picker.png | Color picker |
| refs/06-results.png | Results |
| refs/07-table-laptop.png | Game, laptop, 7 players |
| refs/08-cards.png | Card designs |

Match their layout, colors, sizes and depth closely. They are static mockups, so build real responsive components, not background images.

- **Background:** bright royal-blue radial gradient with an oval table. No flat near-black.
- **Fonts:** Lilita One for headings, numbers and buttons; Nunito ExtraBold for other text. Install both with @fontsource.
- **Cards:** thick white border, solid color, white diamond in the middle, corner value with the color's shape. Draw action symbols as inline SVG.
- **Table:** opponents arranged around the oval with avatar, name, card backs and a count badge. Large draw pile and discard pile in the center, with big curved arrows showing direction.
- **Turn:** glowing ring on the active player that drains with the timer, plus a "YOUR TURN!" banner.
- **Hand:** fanned arc. Playable cards lift up, others are dimmed. With more than 10 cards, switch to horizontal scrolling so every card stays tappable.
- **Buttons:** chunky, with a white outline and a pressed-down effect. Show "UNO!" only when the player can call it.

## Animations
Cards deal out at the start, fly from hand to pile, and fly from the deck when drawn. Arrows spin on Reverse, a stamp appears on Skip, the "+N" total pops and grows with each stacked card, and confetti falls on a win. Keep each under 400 ms, never block input, and respect "reduce motion".

## Rules for the design
- Use original artwork only. No official UNO logo, card art or assets.
- No overlap or clipping at 360x640, 390x844 and 1280x720, with 2 players and with 7, and with 25 cards in hand.

## Check your own work
Use Playwright to screenshot every screen at those sizes, compare each with its reference, list the differences and fix them. Repeat until they match. Also use two separate browser contexts to play a full human-vs-human game by invite link. Tell me anything you still could not test.
