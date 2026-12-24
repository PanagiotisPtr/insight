# Milestone 1 measurements

Throwaway code that tested the risky choices. Measured on a 4-core Linux container without a GPU.

| Question | Result |
| --- | --- |
| Open a 100,000-line diff in one file | 117 ms to parse, code visible 331 ms after navigation |
| Scroll it with open threads | 21 ms per frame at the 95th percentile with software rendering |
| Find 25,000 matches in it | Works, including lines not on screen |
| Text search over 5,000 pull requests (35,000 documents) | 7 ms median, 33 ms at the 95th percentile for the top 100 |
| Same, with a 2,500-id filter from SQLite | 14 ms median, 37 ms at the 95th percentile |
| Fetch every matching id instead of the top 100 | 102 ms median. Too slow, so not used |
| Part of a code name (`Barrier` in `quuxBarrier`) | Not found by default. Works once the parts are indexed as a separate field |
