<?php // Default installation, then remove the sample post, page and comment.
function wp_mail() { return true; }
$_SERVER += ['HTTP_HOST' => 'site.test', 'SERVER_PROTOCOL' => 'HTTP/1.1', 'REMOTE_ADDR' => '127.0.0.1']; define('WP_INSTALLING', true);
require $argv[1] . '/wp-load.php'; require ABSPATH . 'wp-admin/includes/upgrade.php';
wp_install('Site', 'admin', 'admin@example.test', true, '', 'pw');
foreach (get_posts(['post_type' => 'any', 'post_status' => 'any', 'numberposts' => -1]) as $p) wp_delete_post($p->ID, true);
echo "WordPress $wp_version, ", count(get_posts(['post_type' => 'any', 'post_status' => 'any', 'numberposts' => -1])), " items, ", get_comments(['count' => true]), " comments\n";
