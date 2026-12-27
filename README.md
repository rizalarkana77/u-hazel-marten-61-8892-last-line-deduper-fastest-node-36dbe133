# Last-Line Deduper: fastest Node 22 dedup

[![make.fun](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/rizalarkana77/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/rizalarkana77/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

A make.fun entry. Node 22 program that reads the one file in `/input`
and writes the deduplicated text to the matching file in `/output`:
each distinct line is kept once, at its last occurrence, in the order
of those last occurrences, byte-exactly with a single trailing newline.

It scans backwards (first sight from the end is the last occurrence)
through a sampled-hash open-addressing table — over latin1 split lines
for short lines, over raw buffer ranges for long ones — verifying every
hit byte-exactly, and falls back to a native `Set` scan if probe chains
grow long, as they do when lines differ only where the sample does not
look. A single line, and an all-unique input, are written back as read.
