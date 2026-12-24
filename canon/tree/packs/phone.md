# Phone

Something that people use on a phone, with a thumb, for a minute at a time. It is just as good on a wide screen, but the phone comes first.

- The first screen holds what somebody came for. The rest is one column, read straight down.
- One thing fills the screen at a time, and something always leads back to the others. Windows that lie over each other are for large screens.
- The phone can be put away at any moment. Phones close pages that nobody is looking at, so whoever comes back finds the same place and the half-written text. What can't be seen rests, such as a game and its clock.
- What is needed most is at the bottom, where a thumb reaches it, and clear of the phone's own bar. It covers nothing that somebody wants to read.
- Whatever can be pressed is at least 44 by 44, with 8 to the next one. A sign may look smaller than that, but the place that takes the thumb isn't.
- Every press shows at once that it was felt. What happens out of sight says so when it is done, such as a file that was downloaded. Nothing depends on a mouse that rests on something: what it would show is there anyway, or comes with a press.
- Whatever can be done by swiping, pinching or dragging can also be done by pressing. A picture that is moved with a finger doesn't catch somebody who only wants to scroll past.
- The phone's own ways keep working. Back goes one step back in what somebody did, and closes what lies on top, instead of leaving. Two fingers make the page larger.
- What a finger has learned stays where it is. A list that is opened again and again doesn't change its order by itself.
- There is little to type, and choosing is better. The keyboard that opens is the right one for a number, an address or a date. It takes the lower half of the screen, and the field and its button stay in view above it.
- Nothing is wider than the screen, down to 320, and nothing is cut off when somebody has set letters twice as large. A wide table becomes a list, or moves sideways in its own frame, where one can see that it goes on.
- Held sideways, a phone is only about 350 high. What stays in place there takes a fifth of that at most.
- It is useful before everything has arrived. Without a connection it says so, loses nothing, and goes on by itself when there is one again.
- It asks to send messages or to know where somebody is only when they press for something that needs it.

What builders often don't know:

- An iPhone enlarges the whole page when somebody types into a field with letters under 16.
- The browser's bar comes and goes while somebody scrolls, so "as high as the screen" changes. `100dvh` follows it, and `100vh` doesn't. The space for the phone's own bar is `env(safe-area-inset-bottom)`, and needs `viewport-fit=cover`.
- On an iPhone the keyboard lies over the page and doesn't make it shorter. `visualViewport` tells how much is left.
- When something opens under a finger that is held, lifting that finger can press what lies there by then. It happens now and then, and more often when the phone is busy.
- Safari can delete what a page has saved when nobody has used it for seven days. Something that matters isn't kept only there.

Try it at 320 by 568, 390 by 844 and 844 by 390, with touch in place of a mouse and with letters twice as large. Do the whole of what somebody came for, and don't only look at the first screen. A browser on a computer can pretend to be a phone, and finds most faults. Chromium stops pretending as soon as the page shows a page of another site inside it, and says from then on that it has a mouse, so tell it again (seen in December 2026). It has no thumb, no keyboard that covers things, and isn't Safari, so let a real phone use it once.

The one about a held finger we have seen ourselves, in Chromium in December 2026. The other four are from the same month, from what others have published, and we haven't tried them on a real iPhone.
