#!/bin/sh
# Fetch the pinned oracle toolchain into a scratch directory (nothing is installed globally).
# Usage: sh oracle/fetch.sh <dir>     (macOS arm64; for other platforms pick the matching
#        static-php-cli build or any PHP 8.4 CLI and record its version)
set -eu
D="$1"; mkdir -p "$D"; cd "$D"
curl -fsSLO https://downloads.wordpress.org/release/wordpress-7.2.zip
echo "1c2cc8b25bf47aedc0bf5efcdd3188280cadab326ef40f2f90f84940517889a7  wordpress-7.2.zip" | shasum -a 256 -c -
unzip -oq wordpress-7.2.zip wordpress/wp-includes/formatting.php wordpress/license.txt
echo "dd468d5857b23f328e9b2f106909d8438bb7b82fa9a02b1f3f2d052bc191a68d  wordpress/wp-includes/formatting.php" | shasum -a 256 -c -
curl -fsSLO https://dl.static-php.dev/static-php-cli/common/php-8.4.23-cli-macos-aarch64.tar.gz
echo "bba286e442796dbd420d778a016e2817b31d5036d11b3ba316d19a60de912cdc  php-8.4.23-cli-macos-aarch64.tar.gz" | shasum -a 256 -c -
tar -xzf php-8.4.23-cli-macos-aarch64.tar.gz
./php -v | head -1
