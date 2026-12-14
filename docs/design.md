# Product and interaction design

## Primary journey

A user remembers “the train through the mountains next to a video yesterday.” They open the popup and type that phrase. Interpret “yesterday” in the local timezone and offer Sidebar as a removable filter for “next to a video.” Search the remaining words against saved titles and channel names. A result titled “Crossing the Alps by Rail” can match even without shared keywords. This example is synthetic.

    Afterglance                              Open library ↗
    [ Search your recommendations…                      ]
    [ Yesterday × ] [ Sidebar × ]              Clear filters
    -----------------------------------------------------
    [ image ] Crossing the Alps by Rail             12:04
              Example Rail • Sidebar • Yesterday
              Related topic
    -----------------------------------------------------
    [ image ] ...
    Capture on                            Privacy & settings

## Interaction contract

- Open with focus in search and recent items below. Use a compact single column, neutral surfaces, high contrast text, one accent color and visible focus rings. Show duration on the thumbnail. Reserve image space to avoid layout shifts.
- Render text matches immediately. Add semantic matches when ready. Keep keyboard focus on the same video ID. Arrow keys move, Enter opens the validated YouTube video in a new tab, Escape clears the query first.
- Show the actual source and last observed time. Label imported dates as unknown. Explain matches with fixed labels such as “Title match” or “Related topic.” Never infer that a user watched the video.
- The full library shares the query and filters, groups repeated videos across surfaces, and exposes per-video removal. Settings offers pause, semantic search toggle, index rebuild, and confirmed clear-all with counts. Pause stops new capture across tabs and leaves existing results available.
- Empty library explains how to populate it. No results offers to remove date or source constraints. During indexing show progress. If inference fails, keep keyword search and offer retry. A storage failure shows a persistent warning that new items may be missing.
- Use local placeholders by default. Offer remote thumbnails only after explaining that loading them contacts YouTube. Do not fetch video pages, transcripts or channel profiles.

## Scope

Prioritize finding actual saved recommendations. Defer generated answers, sync, automatic collections and other platforms. Titles alone cannot reliably identify visual details like thumbnail color. Do not promise visual search.

## The click that matters

You click one video and notice another just before the page changes. Even if Back shows a different grid, the second video should be in Recent. Keep recording visible cards through the transition. See the [capture and recovery design](capture.md).
