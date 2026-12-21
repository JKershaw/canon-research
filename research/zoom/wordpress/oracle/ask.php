<?php
// Answer one question with real WordPress. Usage: WP_DB_DIR=fresh-copy php ask.php WORDPRESS_DIR QUESTIONS.json INDEX
$_SERVER += ['HTTP_HOST' => 'site.test', 'SERVER_PROTOCOL' => 'HTTP/1.1', 'REMOTE_ADDR' => '127.0.0.1', 'REQUEST_URI' => '/'];
function wp_mail() { return true; }
require $argv[1] . '/wp-load.php'; require_once ABSPATH . 'wp-admin/includes/user.php';
$in = json_decode(file_get_contents($argv[2]), true); $q = $in['questions'][(int) $argv[3]]; $shift = time() - intdiv($in['T0'], 1000); // question time runs from T0
const OUTW = ['publish' => 'published', 'future' => 'scheduled', 'trash' => 'trashed'], CST = ['1' => 'approved', '0' => 'held', 'spam' => 'spam', 'trash' => 'trashed', 'post-trashed' => 'trashed'];
$type = fn($t) => $t === 'page' ? 'page' : 'post';
function item($id) { clean_post_cache($id); $p = $id ? get_post($id) : null; if (!$p) return null; return ['id' => $p->ID, 'type' => $p->post_type === 'page' ? 'page' : 'article', 'title' => $p->post_title, 'content' => $p->post_content, 'slug' => $p->post_name, 'status' => OUTW[$p->post_status] ?? $p->post_status, 'author' => (int) $p->post_author, 'parent' => $p->post_parent ?: null, 'tags' => $p->post_type === 'post' ? wp_get_post_tags($p->ID, ['fields' => 'names']) : [], 'comments' => (int) $p->comment_count]; }
function note($id) { clean_comment_cache($id); $c = get_comment($id); return $c ? ['id' => (int) $c->comment_ID, 'item' => (int) $c->comment_post_ID, 'text' => $c->comment_content, 'status' => CST[$c->comment_approved] ?? $c->comment_approved, 'parent' => $c->comment_parent ?: null] : null; }
$ops = [
  'addUser' => function ($o) { static $n = 0; $n++; return ['id' => wp_insert_user(['user_login' => "u$n", 'user_pass' => 'x', 'user_email' => "u$n@example.test", 'role' => $o['role']]), 'role' => $o['role']]; },
  'removeUser' => fn($id, $o = []) => wp_delete_user($id, $o['giveTo'] ?? null) ? ['id' => $id] : null,
  'save' => function ($o) use ($type, $shift) {
    $a = []; foreach (['id' => 'ID', 'title' => 'post_title', 'content' => 'post_content', 'excerpt' => 'post_excerpt', 'slug' => 'post_name', 'author' => 'post_author', 'parent' => 'post_parent', 'password' => 'post_password'] as $k => $w) if (array_key_exists($k, $o)) $a[$w] = $o[$k] ?? 0;
    if (isset($o['type'])) $a['post_type'] = $type($o['type']); if (isset($o['status'])) $a['post_status'] = array_flip(OUTW)[$o['status']] ?? $o['status'];
    if (isset($o['date'])) { $a['post_date'] = $a['post_date_gmt'] = gmdate('Y-m-d H:i:s', intdiv($o['date'], 1000) + $shift); $a['edit_date'] = true; } if (isset($o['tags'])) $a['tags_input'] = $o['tags'];
    wp_set_current_user($o['author'] ?? (int) get_post($o['id'])->post_author); kses_remove_filters(); kses_init();
    $id = isset($o['id']) ? wp_update_post(wp_slash($a)) : wp_insert_post(wp_slash($a)); if (!$id || is_wp_error($id)) return null; if (isset($o['sticky'])) $o['sticky'] ? stick_post($id) : unstick_post($id); return item($id); },
  'get' => fn($id) => item($id), 'trash' => fn($id) => wp_trash_post($id) ? item($id) : null, 'restore' => fn($id) => wp_untrash_post($id) ? item($id) : null,
  'erase' => function ($id) { $was = item($id); return wp_delete_post($id, true) ? $was : null; },
  'list' => function ($o) { wp_set_current_user(0); $a = ['fields' => 'ids', 'paged' => $o['page'] ?? 1]; if (isset($o['search'])) $a['s'] = $o['search']; if (isset($o['tag'])) $a['tag'] = $o['tag']; global $wp_query, $wp_the_query; $wp_the_query = $wp_query = new WP_Query(); $r = $wp_query->query(array_diff_key($a, ['fields' => 1])); return array_map(fn($p) => $p->ID, $r); },
  'can' => fn($u, $act, $i) => user_can($u ?: 0, $act . '_post', $i),
  'comment' => function ($o) { wp_set_current_user($o['user'] ?? 0); $r = wp_handle_comment_submission(wp_slash(['comment_post_ID' => $o['item'], 'author' => $o['name'] ?? '', 'email' => $o['email'] ?? '', 'comment' => $o['text'], 'comment_parent' => $o['parent'] ?? 0])); return is_wp_error($r) ? null : note($r->comment_ID); },
  'moderate' => fn($id, $s) => wp_set_comment_status($id, ['approved' => 'approve', 'held' => 'hold', 'spam' => 'spam', 'trashed' => 'trash'][$s]) ? note($id) : null, 'getComment' => fn($id) => note($id),
  'tag' => function ($n) { $t = get_term_by('name', $n, 'post_tag'); return $t ? ['name' => $t->name, 'slug' => $t->slug, 'count' => (int) $t->count] : null; },
  'history' => fn($id) => array_values(array_map(fn($r) => ['title' => $r->post_title, 'content' => $r->post_content], wp_get_post_revisions($id, ['order' => 'ASC', 'orderby' => 'ID']))),
  'summary' => function ($id) { wp_set_current_user(0); $GLOBALS['post'] = get_post($id); setup_postdata($GLOBALS['post']); return trim(html_entity_decode(wp_strip_all_tags(apply_filters('the_excerpt', get_the_excerpt($id))), ENT_QUOTES | ENT_HTML5, 'UTF-8')); },
  'wait' => function ($s) { global $wpdb; foreach ($wpdb->get_results("SELECT comment_ID i, comment_date_gmt d FROM $wpdb->comments") as $c) { $d = gmdate('Y-m-d H:i:s', strtotime($c->d . ' UTC') - $s); $wpdb->update($wpdb->comments, ['comment_date' => $d, 'comment_date_gmt' => $d], ['comment_ID' => $c->i]); } return null; },
];
$res = []; $ref = function ($v) use (&$ref, &$res) { if (is_array($v)) return array_map($ref, $v); return is_string($v) && preg_match('/^\$(\d+)$/', $v, $m) ? ($res[$m[1]]['id'] ?? null) : $v; };
foreach ($q['steps'] as $s) { $f = array_shift($s); $res[] = $ops[$f](...array_map($ref, $s)); }
echo json_encode(['id' => $q['id'], 'form' => $q['form'], 'results' => $res], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), "\n";
