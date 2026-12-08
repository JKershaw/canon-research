<?php
// Minimal bootstrap: load unmodified WordPress formatting.php and call wpautop().
// Usage: php oracle.php /path/to/wp-includes/formatting.php < cases.json > outputs.json
// cases.json: [{"id":..., "text":..., "br":true|false}, ...]
error_reporting(E_ALL);
set_error_handler(function ($no, $str, $file, $line) { throw new ErrorException($str, 0, $no, $file, $line); });
define('ABSPATH', __DIR__ . '/');
require $argv[1];
$cases = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
$out = [];
foreach ($cases as $c) {
  $out[] = ['id' => $c['id'], 'out' => wpautop($c['text'], $c['br'])];
}
echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT), "\n";
