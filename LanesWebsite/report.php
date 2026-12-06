<?php
// Rendering reports from the editor's Report pane, which posts JSON here (/report): each becomes an issue on GitHub,
// opened with the token in includes/report/config.php, labelled `rendering` and assigned to the developer. The reporter's
// GitHub username, when they gave one, is checked, named on the issue (so GitHub tells them of every change) and
// assigned too where GitHub allows it (only people with access to the repository can be). Answers with JSON:
// { "issue": 12, "url": "https://github.com/…", "assigned": true, "named": true }, or an error with a status: the
// editor then offers GitHub's own form instead. See docs/develop/Reports.md.

require __DIR__ . '/includes/config.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

function report_answer(int $status, array $answer): void
{
    http_response_code($status);
    echo json_encode($answer, JSON_UNESCAPED_SLASHES);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    report_answer(405, ['error' => 'Reports are sent from the editor.']);
}

// Only from the editor on this site: a browser always names the page's origin on a POST like this one
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$host = $_SERVER['HTTP_HOST'] ?? '';
$from = parse_url($origin);
$fromHost = ($from['host'] ?? '') . (isset($from['port']) ? ':' . $from['port'] : '');
if ($origin === '' || $fromHost !== $host) {
    report_answer(403, ['error' => 'Reports are sent from the editor.']);
}

$configFile = __DIR__ . '/includes/report/config.php';
$config = array_merge([
    'github_token' => '',
    'repository' => 'MarcelMarzec/LaneStudio',
    'assignee' => 'MarcelMarzec',
    'per_hour' => 5,
    'per_day' => 20,
], is_file($configFile) ? (array) require $configFile : []);

$input = json_decode((string) file_get_contents('php://input', false, null, 0, 65536), true);
if (!is_array($input)) {
    report_answer(400, ['error' => 'Not a report.']);
}
// a field people never see: filled in, it was a robot
if (!empty($input['website'])) {
    report_answer(200, ['ok' => true]);
}
if ($config['github_token'] === '') {
    report_answer(503, ['error' => 'Reports can\'t be sent from here yet.']);
}
$title = trim((string) ($input['title'] ?? ''));
$body = trim((string) ($input['body'] ?? ''));
$kinds = ['drawn_wrong', 'tags_wrong', 'not_drawn', 'suggestion', 'routing', 'other'];
if (mb_strlen($title) < 5 || mb_strlen($title) > 150 || mb_strlen($body) < 20 || mb_strlen($body) > 20000
    || !in_array($input['kind'] ?? '', $kinds, true)) {
    report_answer(400, ['error' => 'The report is missing something, or is too long.']);
}

// Nobody is notified from someone's text: an @ before a name gets a zero-width space after it
$quiet = fn(string $text): string => preg_replace('/@(?=[A-Za-z0-9])/u', "@\u{200B}", $text);
$title = $quiet(preg_replace('/\s+/u', ' ', $title));
$body = $quiet($body);
// The reporter's GitHub username, when they gave one in the Lane Studio settings
$github = ltrim(trim((string) ($input['github'] ?? '')), '@');
if (!preg_match('/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/', $github)) {
    $github = '';
}

/** A call to GitHub's API with the token: [status, the answer decoded] */
function report_github(string $method, string $path, ?array $data, string $token): array
{
    $context = stream_context_create(['http' => [
        'method' => $method,
        'header' => implode("\r\n", [
            'Authorization: Bearer ' . $token,
            'Accept: application/vnd.github+json',
            'X-GitHub-Api-Version: 2022-11-28',
            'User-Agent: LaneStudio-reports',
            'Content-Type: application/json',
        ]),
        'content' => $data === null ? '' : json_encode($data),
        'timeout' => 15,
        'ignore_errors' => true,
    ]]);
    $response = @file_get_contents('https://api.github.com' . $path, false, $context);
    $status = 0;
    foreach ($http_response_header ?? [] as $line) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $m)) {
            $status = (int) $m[1];
        }
    }
    return [$status, $response === false ? null : json_decode($response, true)];
}

// How many reports each address sent today, kept as a hash of the address with a random salt (never the address
// itself); the salt and the counts are thrown away when the day changes
$limitsFile = __DIR__ . '/includes/report/limits.json';
$now = time();
$today = date('Y-m-d');
$handle = fopen($limitsFile, 'c+');
if ($handle && flock($handle, LOCK_EX)) {
    $limits = json_decode((string) stream_get_contents($handle), true);
    if (!is_array($limits) || ($limits['day'] ?? '') !== $today || !is_string($limits['salt'] ?? null)) {
        $limits = ['day' => $today, 'salt' => bin2hex(random_bytes(16)), 'sent' => []];
    }
    $who = hash('sha256', $limits['salt'] . '|' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    $times = (array) ($limits['sent'][$who] ?? []);
    $lastHour = count(array_filter($times, fn($t) => $t > $now - 3600));
    if ($lastHour >= (int) $config['per_hour'] || count($times) >= (int) $config['per_day']) {
        flock($handle, LOCK_UN);
        fclose($handle);
        report_answer(429, ['error' => 'Too many reports from here for now: please try again later.']);
    }
    $limits['sent'][$who] = [...$times, $now];
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($limits));
    flock($handle, LOCK_UN);
    fclose($handle);
}

$token = (string) $config['github_token'];
$repository = (string) $config['repository'];

// The reporter is named only if GitHub knows the name: then the mention tells GitHub to send them every change
$named = false;
if ($github !== '') {
    [$status, $user] = report_github('GET', '/users/' . rawurlencode($github), null, $token);
    if ($status === 200 && is_array($user) && isset($user['login'])) {
        $github = (string) $user['login'];
        $named = true;
        $body .= "\n\n### Reported by\n\n@$github\n";
    }
}

// The issue, assigned to the developer
[$status, $issue] = report_github('POST', "/repos/$repository/issues", [
    'title' => $title,
    'body' => $body,
    'labels' => ['rendering'],
    'assignees' => array_values(array_filter([(string) $config['assignee']])),
], $token);
if (!is_array($issue) || !isset($issue['number'], $issue['html_url'])) {
    error_log("Lane Studio report: GitHub refused the issue ($status): " . substr(json_encode($issue), 0, 300));
    report_answer(502, ['error' => 'The report could not be sent from here.']);
}

// The reporter assigned too: GitHub leaves out anyone it can't assign (people without access to the repository), so
// the answer says whether they were
$assigned = false;
if ($named) {
    [, $updated] = report_github('POST', "/repos/$repository/issues/{$issue['number']}/assignees", [
        'assignees' => [$github],
    ], $token);
    foreach ((array) ($updated['assignees'] ?? []) as $assignee) {
        if (strcasecmp((string) ($assignee['login'] ?? ''), $github) === 0) {
            $assigned = true;
        }
    }
}

report_answer(201, ['issue' => $issue['number'], 'url' => $issue['html_url'], 'assigned' => $assigned, 'named' => $named]);
