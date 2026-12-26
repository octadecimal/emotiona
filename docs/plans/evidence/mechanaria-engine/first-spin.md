# Time to the first spin

How long the Pocket Lines page takes from opening until the spin button can be pressed, for Slice 14 of the [Mechanaria engine plan](../../mechanaria-engine.md). It was measured on Dec 25, 2026. There is no limit yet.

| Condition | Median | Fastest | Slowest |
| --- | --- | --- | --- |
| No limits | 0.74 s | 0.62 s | 0.97 s |
| Processor slowed 4 times, 10 Mbit/s down, 40 ms delay | 2.7 s | 2.2 s | 3.3 s |

Until then the page fetches 22 files with 776 kB in all. Compressed with gzip they would be 276 kB, but the preview server does not compress.

| Files | Number | Size | With gzip |
| --- | --- | --- | --- |
| Scripts | 5 | 699 kB | 207 kB |
| Images | 9 | 57 kB | 51 kB |
| Sounds | 5 | 17 kB | 16 kB |
| The page, its styles and the session's answer | 3 | 4 kB | 2 kB |

## How

- The page was built with `vite build` and served by `vite preview`, with the real server behind it, all on one machine.
- Each row is ten loads in Chromium without a window, at 1280 by 720, each with an empty cache. The limits are those of the browser's own developer tools.
- The time runs from the start of the navigation to the first frame in which the page's spin button is not marked as disabled. By then the session has started.
- The machine is a desktop with Windows that was doing other work too. The browser drew without a graphics card, so a device with one should start sooner.
