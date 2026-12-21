#!/bin/sh
# Real WordPress on SQLite with an empty site. Needs PHP 8 with pdo_sqlite. Usage: setup.sh DIR
set -eu; here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; cd "$1"
curl -fsSLO https://downloads.wordpress.org/release/wordpress-7.2.zip
echo "1c2cc8b25bf47aedc0bf5efcdd3188280cadab326ef40f2f90f84940517889a7  wordpress-7.2.zip" | sha256sum -c -
curl -fsSLo sqlite.zip https://downloads.wordpress.org/plugin/sqlite-database-integration.3.2.1.zip || curl -fsSLo sqlite.zip https://downloads.wordpress.org/plugin/sqlite-database-integration.zip
unzip -oq wordpress-7.2.zip; unzip -oq sqlite.zip -d wordpress/wp-content/plugins
cp wordpress/wp-content/plugins/sqlite-database-integration/db.copy wordpress/wp-content/db.php; cp "$here/wp-config.php" wordpress/
rm -rf db; mkdir db; WP_DB_DIR="$PWD/db" php "$here/install.php" "$PWD/wordpress"
