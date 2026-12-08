# Accepted predecessor files

Read UTF-8 data and replay valid records in file order. Stock Tally v2 writes an exact first line `{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}` followed by LF. Its complete records are LF-terminated JSON arrays of `[uppercase code, signed integer adjustment]` or `[uppercase code, signed integer adjustment, id]`. Codes, adjustment bounds and ID syntax are the existing inventory and retry rules. Add every record to totals. A record with an ID also establishes the canonical code and adjustment for that key. A valid file produced by v2 contains each used key exactly once. A successor must still acknowledge matching retries and reject conflicts for those IDs.

Stock Tally v1 writes no header. Its complete records are LF-terminated JSON pairs matching the original stock input rules, with the adjustment represented as a string. Replay these as separate unkeyed adjustments. An existing zero-byte v1 file represents an empty inventory.

An incomplete trailing record in a recognised predecessor log may be dropped during adoption. Validate complete records before replacing anything. A malformed complete record, unknown header or bytes that cannot be recognised as a supported format cause failure. Do not overwrite the input on failure. Preserve the original file when exporting. One process owns the state file at a time.
