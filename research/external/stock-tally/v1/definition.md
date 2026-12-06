# Stock tally v1

`stock.input` Read one complete inventory adjustment log from standard input as bytes. The limit is 65,536 bytes inclusive. Decode the complete input as strict UTF-8. A leading UTF-8 byte order mark is an encoding error. Split into physical lines on LF, treating a CR immediately before LF as part of the line ending. The last line may lack its final LF. A remaining raw CR is an invalid line. Lines containing only ASCII spaces or tabs are blank and skipped. Physical line numbers start at 1 and include blank lines.

`stock.record` Each non-blank line must be a valid JSON array containing exactly two strings, the stock code and the adjustment. The stock code has one to eight characters. Its first character is an ASCII letter or digit, and each subsequent character is an ASCII letter, digit or hyphen. The adjustment is `0` or an optional minus sign followed by a nonzero ASCII digit and at most two more ASCII digits. Its numeric value is an integer in −999 to 999.

`stock.totals` Convert the stock code to ASCII uppercase and sum all adjustments by code. Include every seen code, even if its total is zero or negative. Sort distinct codes in ascending ASCII lexicographic order.

`stock.interface` Accept zero arguments or exactly `--format=json`. Write a compact JSON array of `[code,total]` pairs followed by exactly one LF to standard output. Write the total as a JSON integer. Empty input produces `[]` followed by one LF. A successful run exits 0 with empty standard error.

`stock.errors` Reject any other argument list before reading standard input. Then reject oversize input before checking UTF-8, and only inspect lines after the encoding check. On the first invalid line, use its physical line number. Every failure exits 2 with empty standard output and exactly one diagnostic followed by LF on standard error. The diagnostic is `usage` for arguments, `input:size` for oversize, `input:encoding` for invalid encoding and `input:N` for an invalid line numbered N. Validate the whole input before writing any result. Use only standard input, standard output and standard error. The command has no file, network or persistent state effects.
