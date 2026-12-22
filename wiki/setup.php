<?php
/**
 * Sets up Lane Studio's wiki on the web host, or updates it: run it in cPanel's Terminal (or over SSH) with
 *
 *     php setup.php
 *
 * It downloads MediaWiki and checks it, installs it in `/w/` with its pages at `/wiki/`, makes the administrator's
 * account and the bot that publishes `docs/`, and prints the bot's password to save as a GitHub secret. Run again, it
 * updates MediaWiki and the settings and leaves the pages, accounts and pictures alone. See docs/develop/Wiki.md.
 *
 * It asks for what it needs. Without a terminal (a cron job), give the answers as environment variables: WIKI_ROOT,
 * WIKI_URL, WIKI_DB_TYPE (mysql or sqlite), WIKI_DB_HOST, WIKI_DB_NAME, WIKI_DB_USER, WIKI_DB_PASSWORD, WIKI_ADMIN,
 * WIKI_ADMIN_PASSWORD, WIKI_ADMIN_EMAIL. WIKI_SETTINGS is a settings.php to use in place of the repository's,
 * and WIKI_REF the branch it is read from.
 */

const MEDIAWIKI = '1.47.1';
const MEDIAWIKI_SHA256 = '70c5d1f877da8da38d7726e120918a8acef7cbb96cd3c314cc9ff5e98eb5ea6e';
const POPUPS_COMMIT = 'b87164180f754900ee257d32db3ea0c044afe285';
const PHP_NEEDED = '8.3.0';
const REPOSITORY = 'MarcelMarzec/LaneStudio';
const BOT = 'LaneStudioBot';
// the extensions and skins the wiki uses: the rest are left out, to save files on the host
const EXTENSIONS = [
    'CategoryTree', 'Cite', 'ConfirmEdit', 'MultimediaViewer', 'Nuke', 'PageImages', 'ParserFunctions', 'SpamBlacklist',
    'SyntaxHighlight_GeSHi', 'TemplateData', 'TemplateStyles', 'TextExtracts', 'WikiEditor'
];

if (PHP_SAPI !== 'cli') exit("Run this from the command line.\n");

function say(string $text): void { echo $text, "\n"; }
function stop(string $text): never { fwrite(STDERR, "\nStopped: $text\n"); exit(1); }

/** An answer: from the environment, or asked for (its default taken on Enter; a secret isn't shown as it is typed) */
function ask(string $variable, string $question, string $default = '', bool $secret = false): string
{
    $given = getenv($variable);
    if ($given !== false) return $given;
    if (!stream_isatty(STDIN)) return $default !== '' ? $default : stop("$variable isn't set, and there is no terminal to ask in.");
    do {
        echo $question, $default !== '' ? " [$default]" : '', ': ';
        if ($secret) shell_exec('stty -echo');
        $line = fgets(STDIN);
        if ($secret) { shell_exec('stty echo'); echo "\n"; }
        if ($line === false) stop('no answer.');
        $answer = trim($line) !== '' ? trim($line) : $default;
    } while ($answer === '');
    return $answer;
}

/** Runs a command, its arguments given one by one, and returns what it printed; stops if it fails */
function run(array $command, array $env = [], ?string $shownAs = null): string
{
    $process = proc_open($command, [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]], $pipes, null, $env + getenv());
    if (!$process) stop('could not start ' . ($shownAs ?? $command[0]));
    $output = stream_get_contents($pipes[1]);
    if (proc_close($process) !== 0) stop(($shownAs ?? implode(' ', $command)) . " failed:\n" . trim($output));
    return $output;
}

function download(string $url, string $to): void
{
    say("Downloading $url");
    $file = fopen($to, 'w');
    $curl = curl_init($url);
    curl_setopt_array($curl, [
        CURLOPT_FILE => $file, CURLOPT_FOLLOWLOCATION => true, CURLOPT_FAILONERROR => true, CURLOPT_USERAGENT => 'LaneStudio-wiki-setup'
    ]);
    $ok = curl_exec($curl);
    fclose($file);
    if (!$ok) stop("the download failed: " . curl_error($curl));
}

/** Unpacks a .tar.gz into a folder, without the folder it wraps everything in */
function unpack_into(string $archive, string $folder): void
{
    if (!is_dir($folder)) mkdir($folder, 0755, true);
    run(['tar', '-xzf', $archive, '-C', $folder, '--strip-components=1']);
}

function remove(string $path): void
{
    if (is_dir($path) && !is_link($path)) run(['rm', '-rf', '--', $path]);
    elseif (file_exists($path)) unlink($path);
}

// --- The host -------------------------------------------------------------------------------------------------------

foreach (['proc_open', 'shell_exec'] as $function) {
    if (!function_exists($function)) stop("this PHP has $function turned off. Ask the host to allow it on the command line.");
}
if (version_compare(PHP_VERSION, PHP_NEEDED) < 0) {
    // the terminal's PHP is often older than the website's: use a newer one when the host has it
    $newer = array_merge(glob('/opt/cpanel/ea-php8[3-9]/root/usr/bin/php') ?: [], glob('/opt/alt/php8[3-9]/usr/bin/php') ?: [],
        glob('/usr/local/php8[3-9]/bin/php') ?: []);
    if (!$newer) stop('MediaWiki ' . MEDIAWIKI . ' needs PHP ' . PHP_NEEDED . ' or later; this is ' . PHP_VERSION . '.');
    say('Using ' . end($newer) . ' (this terminal\'s PHP is ' . PHP_VERSION . ')');
    passthru(implode(' ', array_map('escapeshellarg', [end($newer), ...$argv])), $code);
    exit($code);
}
foreach (['curl', 'dom', 'fileinfo', 'iconv', 'intl', 'mbstring', 'openssl', 'xml', 'xmlreader'] as $extension) {
    if (!extension_loaded($extension)) stop("PHP's $extension extension is missing: turn it on in cPanel's \"Select PHP Version\".");
}
umask(0022);

/** The folder of lanestudio.marcelmarzec.com: the one that holds the website and the editor */
function find_root(): string
{
    $home = getenv('HOME') ?: dirname(__DIR__);
    foreach (['', '/*', '/*/*', '/*/*/*'] as $depth) {
        foreach (glob("$home$depth/editor/land.html") ?: [] as $found) {
            $root = dirname($found, 2);
            if (is_file("$root/index.php") && is_file("$root/statistics.php")) return $root;
        }
    }
    return '';
}
$root = rtrim(ask('WIKI_ROOT', 'The website\'s folder (the one with statistics.php and editor/ in it)', find_root()), '/');
if (!is_dir($root) || !is_file("$root/statistics.php")) stop("$root isn't the website's folder: it has no statistics.php.");
$url = rtrim(getenv('WIKI_URL') ?: 'https://lanestudio.marcelmarzec.com', '/');
$w = "$root/w";
$update = is_file("$w/LocalSettings.php");
// (a setup that stopped partway leaves its own files behind, marked as such: they are made again)
$unfinished = is_file("$w/.lanestudio-setup");
if (is_dir($w) && !$update && !$unfinished && count(scandir($w)) > 2) stop("$w has files in it but no wiki. Move it away, then run this again.");
if (is_dir("$root/wiki") && !is_file("$root/wiki/.htaccess") && count(scandir("$root/wiki")) > 2) stop("$root/wiki has files in it already. Move them away, then run this again.");
say($update ? "Updating the wiki in $w" : "Setting up the wiki in $w");

// --- The answers, asked before anything is downloaded ------------------------------------------------------------------

$answers = [];
if (!$update) {
    $type = getenv('WIKI_DB_TYPE') ?: 'mysql';
    if ($type === 'mysql') {
        if (!extension_loaded('mysqli')) stop('PHP\'s mysqli extension is missing: turn it on in cPanel\'s "Select PHP Version".');
        $answers['host'] = getenv('WIKI_DB_HOST') ?: 'localhost';
        $answers['name'] = ask('WIKI_DB_NAME', 'Database name (cPanel puts your account\'s name in front, as in name_wiki)');
        $answers['user'] = ask('WIKI_DB_USER', 'Database user');
        $answers['password'] = ask('WIKI_DB_PASSWORD', 'Database password (not shown as you type)', '', true);
        mysqli_report(MYSQLI_REPORT_OFF);
        $database = @new mysqli($answers['host'], $answers['user'], $answers['password'], $answers['name']);
        if ($database->connect_errno) stop("the database didn't let us in: {$database->connect_error}");
        if ($database->query('SHOW TABLES')->num_rows > 0) stop("the database {$answers['name']} already has tables in it. Make a new, empty one for the wiki.");
        $server = $database->server_info;
        preg_match('/(\d+\.\d+\.\d+)-MariaDB/i', $server, $maria);
        [$needed, $has] = $maria ? ['10.11.0', $maria[1]] : ['5.7.0', $server];
        if (version_compare($has, $needed) < 0) {
            stop("the database server is $server and MediaWiki " . MEDIAWIKI . " needs $needed or later. Run this again with "
                . 'WIKI_DB_TYPE=sqlite in front (WIKI_DB_TYPE=sqlite php setup.php) to keep the pages in a file instead.');
        }
        say("The database answers ($server)");
    }
    $answers['admin'] = ask('WIKI_ADMIN', 'Your account\'s name on the wiki', 'MarcelMarzec');
    do {
        $answers['adminPassword'] = ask('WIKI_ADMIN_PASSWORD', 'A password for it, 10 characters or more (not shown)', '', true);
        $short = strlen($answers['adminPassword']) < 10;
        if ($short && getenv('WIKI_ADMIN_PASSWORD') !== false) stop('WIKI_ADMIN_PASSWORD is shorter than 10 characters.');
    } while ($short);
    $answers['email'] = ask('WIKI_ADMIN_EMAIL', 'Your email, for password resets ("none" to leave out)', 'none');
}

// --- MediaWiki --------------------------------------------------------------------------------------------------------

$work = "$root/w-setup-" . bin2hex(random_bytes(4));
mkdir($work, 0700);
register_shutdown_function(static fn () => remove($work));

$settings = getenv('WIKI_SETTINGS') ?: (is_file(__DIR__ . '/settings.php') ? __DIR__ . '/settings.php' : '');
if ($settings === '') {
    $settings = "$work/settings.php";
    download('https://raw.githubusercontent.com/' . REPOSITORY . '/' . (getenv('WIKI_REF') ?: 'mm/lane-studio-main') . '/wiki/settings.php', $settings);
}

preg_match("/MW_VERSION', '([^']+)'/", $update ? (string)@file_get_contents("$w/includes/Defines.php") : '', $installed);
if (($installed[1] ?? '') === MEDIAWIKI) {
    say('MediaWiki ' . MEDIAWIKI . ' is already here');
} else {
    $release = implode('.', array_slice(explode('.', MEDIAWIKI), 0, 2));
    download("https://releases.wikimedia.org/mediawiki/$release/mediawiki-" . MEDIAWIKI . '.tar.gz', "$work/mediawiki.tar.gz");
    if (hash_file('sha256', "$work/mediawiki.tar.gz") !== MEDIAWIKI_SHA256) stop('the download isn\'t the MediaWiki release this script knows. Try again.');
    say('Unpacking it');
    unpack_into("$work/mediawiki.tar.gz", "$work/w");
    download('https://github.com/wikimedia/mediawiki-extensions-Popups/archive/' . POPUPS_COMMIT . '.tar.gz', "$work/popups.tar.gz");
    foreach (scandir("$work/w/extensions") as $name) {
        if ($name[0] !== '.' && is_dir("$work/w/extensions/$name") && !in_array($name, EXTENSIONS, true)) remove("$work/w/extensions/$name");
    }
    unpack_into("$work/popups.tar.gz", "$work/w/extensions/Popups");
    foreach (scandir("$work/w/skins") as $name) {
        if ($name[0] !== '.' && is_dir("$work/w/skins/$name") && $name !== 'Vector') remove("$work/w/skins/$name");
    }
    // tests, and the web installer (this script does its work)
    foreach (['tests', 'mw-config', 'docs', ...array_map(static fn ($path) => substr($path, strlen("$work/w/")), glob("$work/w/{extensions,skins}/*/tests", GLOB_BRACE))] as $path) {
        remove("$work/w/$path");
    }
    if ($update) {
        // the pictures and the host's own settings stay; the old MediaWiki goes only once the new one is in place
        remove("$work/w/images");
        rename("$w/images", "$work/w/images");
        copy("$w/LocalSettings.php", "$work/w/LocalSettings.php");
        chmod("$work/w/LocalSettings.php", 0600);
        rename($w, "$work/old");
    } elseif ($unfinished) {
        remove($w);
    } elseif (is_dir($w)) {
        rmdir($w);
    }
    if (!$update) touch("$work/w/.lanestudio-setup");
    rename("$work/w", $w);
}

$php = PHP_BINARY;
$maintenance = static fn (string $script, array $arguments = [], array $env = []) =>
    run([$php, '-d', 'memory_limit=512M', "$w/maintenance/run.php", $script, ...$arguments], $env, "MediaWiki's $script");

if (!$update) {
    say('Installing it (a minute or two)');
    file_put_contents("$work/admin", $answers['adminPassword']);
    // the pages' file, when there is no database server, is kept out of the website's reach
    $data = (getenv('HOME') ?: stop('HOME isn\'t set.')) . '/lanestudio-wiki-data';
    if ($type === 'sqlite' && !is_dir($data)) mkdir($data, 0700);
    $database = $type === 'mysql'
        ? ['--dbtype=mysql', "--dbserver={$answers['host']}", "--dbname={$answers['name']}", "--dbuser={$answers['user']}", "--dbpassfile=$work/database"]
        : ['--dbtype=sqlite', '--dbname=lanestudio_wiki', "--dbpath=$data"];
    if ($type === 'mysql') file_put_contents("$work/database", $answers['password']);
    $maintenance('install', [
        ...$database, "--server=$url", '--scriptpath=/w', '--lang=en', '--skins=Vector', "--passfile=$work/admin",
        'Lane Studio Wiki', $answers['admin']
    ]);
    $local = file_get_contents("$w/LocalSettings.php");
    $email = $answers['email'] === 'none' ? '' : $answers['email'];
    file_put_contents("$w/LocalSettings.php", rtrim($local) . "\n\n"
        . '$wgPasswordSender = \'noreply@' . parse_url($url, PHP_URL_HOST) . "';\n"
        . ($email ? '$wgEmergencyContact = ' . var_export($email, true) . ";\n" : '')
        . "// Lane Studio's settings: setup.php writes this file from the repository's wiki/settings.php\n"
        . "require_once __DIR__ . '/LaneStudioSettings.php';\n");
    chmod("$w/LocalSettings.php", 0600);
    unlink("$w/.lanestudio-setup");
}
copy($settings, "$w/LaneStudioSettings.php");

// --- Addresses ----------------------------------------------------------------------------------------------------------
// Both folders have rewrite rules of their own, which replace the website's (its .htaccess drops .php from addresses,
// which would break MediaWiki), and neither sends the website's Content-Security-Policy, which blocks MediaWiki's scripts.

$https = <<<'HTACCESS'
  RewriteEngine On
  RewriteCond %{HTTPS} !=on
  RewriteCond %{HTTP:X-Forwarded-Proto} !=https
  RewriteCond %{SERVER_PORT} !=443
  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
HTACCESS;
if (str_starts_with($url, 'http://')) $https = '  RewriteEngine On';
$policy = <<<'HTACCESS'
<IfModule mod_headers.c>
  Header always unset Content-Security-Policy
  Header unset Content-Security-Policy
</IfModule>
HTACCESS;
if (!is_dir("$root/wiki")) mkdir("$root/wiki", 0755);
file_put_contents("$root/wiki/.htaccess", <<<HTACCESS
# Lane Studio's wiki: /wiki/Page_name is shown by MediaWiki in /w/. Written by the repository's wiki/setup.php.
<IfModule mod_rewrite.c>
$https
  RewriteRule ^ /w/index.php [L]
</IfModule>
$policy

HTACCESS);
file_put_contents("$w/.htaccess", <<<HTACCESS
# Lane Studio's wiki: MediaWiki itself. Written by the repository's wiki/setup.php.
<IfModule mod_rewrite.c>
$https
  RewriteRule ^(?:includes|languages|maintenance|serialized|sql|vendor)/ - [F,L]
  RewriteRule ^cache/ - [F,L]
</IfModule>
$policy
<Files "LocalSettings.php">
  Require all denied
</Files>

HTACCESS);

say('Making its tables');
// (the release's own list of libraries can lag a patch behind the ones it ships, which `update` would stop at)
$maintenance('update', ['--quick', '--skip-external-dependencies']);

// --- The administrator's email, the bot, and the first page ---------------------------------------------------------------

file_put_contents("$work/accounts.php", <<<'PHP'
<?php
use MediaWiki\Maintenance\Maintenance;
use MediaWiki\User\BotPassword;

class LaneStudioAccounts extends Maintenance {
    public function execute() {
        $services = $this->getServiceContainer();
        $email = getenv('LS_EMAIL');
        if ($email) {
            $admin = $services->getUserFactory()->newFromName(getenv('LS_ADMIN'));
            $admin->setEmail($email);
            $admin->confirmEmail();
            $admin->saveSettings();
        }
        $bot = $services->getUserFactory()->newFromName(getenv('LS_BOT'));
        // an ordinary account with no password of its own: only its bot password signs in
        if (!$bot->isRegistered()) {
            $bot->addToDatabase();
            $bot->setToken();
            $bot->saveSettings();
        }
        $groups = $services->getUserGroupManager();
        $groups->addUserToGroup($bot, 'bot');
        $password = BotPassword::newUnsaved([
            'user' => $bot,
            'appId' => 'publish',
            'grants' => ['basic', 'highvolume', 'editpage', 'editprotected', 'createeditmovepage', 'uploadfile',
                'uploadeditmovefile', 'delete', 'editinterface', 'editsiteconfig', 'docs']
        ]);
        $exists = BotPassword::newFromUser($bot, 'publish', IDBAccessObject::READ_LATEST);
        $hash = $services->getPasswordFactory()->newFromPlaintext(getenv('LS_BOT_PASSWORD'));
        $status = $password->save($exists ? 'update' : 'insert', $hash);
        if (!$status->isGood()) $this->fatalError($status);
    }
}
return LaneStudioAccounts::class;
PHP);
$botPassword = bin2hex(random_bytes(16));
// on an update the bot keeps its password, unless a new one is asked for with --new-bot-password (or the first run
// stopped before it was made)
$botMade = "// The bot is made: setup.php gives it a new password only when asked\n";
$first = !str_contains(file_get_contents("$w/LocalSettings.php"), $botMade);
$makeBot = $first || in_array('--new-bot-password', $argv, true);
if ($makeBot) {
    $maintenance("$work/accounts.php", [], [
        'LS_ADMIN' => $answers['admin'] ?? '', 'LS_EMAIL' => ($answers['email'] ?? 'none') === 'none' ? '' : $answers['email'],
        'LS_BOT' => BOT, 'LS_BOT_PASSWORD' => $botPassword
    ]);
}
if ($first) {
    file_put_contents("$w/LocalSettings.php", $botMade, FILE_APPEND);
    $page = popen(implode(' ', array_map('escapeshellarg', [$php, "$w/maintenance/run.php", 'edit', '--user=' . BOT, '--summary=The wiki is set up', '--bot', 'Main Page'])) . ' > /dev/null 2>&1', 'w');
    fwrite($page, "__NOINDEX__\n'''Lane Studio's wiki opens here soon.''' Until then, the guide is on [https://github.com/" . REPOSITORY . "/wiki GitHub].\n");
    pclose($page);
}

// --- Does it answer? ------------------------------------------------------------------------------------------------------

/** The status and the text of a page of the wiki, as a visitor gets it */
$visit = static function (string $address) use ($url): array {
    $curl = curl_init($url . $address);
    curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_USERAGENT => 'LaneStudio-wiki-setup', CURLOPT_TIMEOUT => 60]);
    $text = (string)curl_exec($curl);
    return [curl_getinfo($curl, CURLINFO_RESPONSE_CODE), $text];
};
$problems = [];
[$status, $text] = $visit('/wiki/Main_Page');
if ($status !== 200 || !str_contains($text, 'MediaWiki ' . MEDIAWIKI)) $problems[] = "$url/wiki/Main_Page answers $status" . ($status === 200 ? ', but not from this wiki' : '');
[$status, $text] = $visit('/w/api.php?action=query&meta=siteinfo&format=json');
if ($status !== 200 || !str_contains($text, 'Lane Studio Wiki')) $problems[] = "$url/w/api.php answers $status";
[$status] = $visit('/w/LocalSettings.php');
if ($status === 200) $problems[] = "$url/w/LocalSettings.php should be refused, and isn't";

say('');
if ($problems) {
    say("The wiki is installed, but something is in its way:\n  * " . implode("\n  * ", $problems) . "\nSend these lines back and I'll look.");
} else {
    say("The wiki is up: $url/wiki/Main_Page");
}
if ($makeBot) {
    say("\nOne thing left. Open https://github.com/" . REPOSITORY . "/settings/secrets/actions/new and add this secret:\n");
    say('    Name:    WIKI_BOT_PASSWORD');
    say("    Secret:  $botPassword\n");
    say('It is shown only this once. If it is lost, run: php setup.php --new-bot-password');
}
exit($problems ? 1 : 0);
