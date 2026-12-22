<?php
/**
 * Lane Studio's settings for its wiki, loaded at the end of the wiki's LocalSettings.php (which holds only what the
 * host gave it: the database, the secret keys). `setup.php` copies this file to `/w/LaneStudioSettings.php`; change it
 * here and run `setup.php` again to update the wiki.
 */
if (!defined('MEDIAWIKI')) exit;

// --- Name and addresses: MediaWiki lives in /w/, its pages are served at /wiki/Page_name

$wgSitename = 'Lane Studio Wiki';
$wgMetaNamespace = 'Lane_Studio_Wiki';
$wgScriptPath = '/w';
$wgArticlePath = '/wiki/$1';
$wgUsePathInfo = true;
$wgLanguageCode = 'en';
$wgLocaltimezone = 'Europe/London';
$wgDefaultUserOptions['date'] = 'dmy';

// the site is behind Cloudflare: the reader's own address is in X-Forwarded-For, believed only from Cloudflare's
// published ranges (https://www.cloudflare.com/ips/)
$wgUseCdn = false;
$wgCdnServersNoPurge = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
    '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
    '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22', '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32',
    '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'
];

// --- Look: Vector 2022, as the OSM wiki offers, following the reader's light or dark setting

wfLoadSkin('Vector');
$wgDefaultSkin = 'vector-2022';
$wgDefaultUserOptions['vector-theme'] = 'os';
$wgVectorResponsive = true;
$wgLogos = [
    'icon' => '/assets/img/lanestudio-mark.svg',
    '1x' => '/assets/img/lanestudio-mark.svg'
];
$wgFavicon = '/assets/img/lanestudio-mark.svg';

// --- Extensions: all ship with MediaWiki except Popups, which setup.php adds

wfLoadExtensions([
    'CategoryTree', 'Cite', 'ConfirmEdit', 'ConfirmEdit/QuestyCaptcha', 'MultimediaViewer', 'Nuke', 'PageImages',
    'ParserFunctions', 'Popups', 'SpamBlacklist', 'SyntaxHighlight_GeSHi', 'TemplateData', 'TemplateStyles',
    'TextExtracts', 'WikiEditor'
]);
$wgPFEnableStringFunctions = true;
// page previews on hover, for everyone
$wgPopupsHideOptInOnPreferencesPage = true;
$wgPopupsReferencePreviews = false;
$wgExtractsRemoveClasses[] = '.ls-feature';
$wgExtractsRemoveClasses[] = '.ls-note';
$wgExtractsRemoveClasses[] = '.navbox';

// --- Pages: a tree of sub pages, each with a breadcrumb back to its area

$wgNamespacesWithSubpages[NS_MAIN] = true;
$wgNamespacesWithSubpages[NS_TEMPLATE] = true;
$wgRestrictDisplayTitle = false;

// --- Pictures: written by the bot; an SVG is shown as it is, no converter needed

$wgEnableUploads = true;
$wgFileExtensions = ['png', 'jpg', 'jpeg', 'webp', 'svg'];
$wgSVGNativeRendering = true;

// --- Who may edit: the pages are written from docs/ in the repository, so only the bot and administrators change
// them. Talk pages are open to anyone with an account.

$wgAvailableRights[] = 'editdocs';
$wgGroupPermissions['sysop']['editdocs'] = true;
$wgGroupPermissions['bot']['editdocs'] = true;
foreach ([
    NS_MAIN, NS_USER, NS_PROJECT, NS_FILE, NS_TEMPLATE, NS_HELP, NS_CATEGORY
] as $namespace) {
    $wgNamespaceProtection[$namespace] = ['editdocs'];
}

// what the bot's password may do, beside MediaWiki's own grants
$wgGrantPermissions['docs']['editdocs'] = true;
$wgGrantRiskGroups['docs'] = 'low';

$wgGroupPermissions['*']['edit'] = false;
$wgGroupPermissions['*']['createpage'] = false;
$wgGroupPermissions['*']['createtalk'] = false;
$wgGroupPermissions['*']['createaccount'] = true;
$wgGroupPermissions['user']['createpage'] = false;
$wgGroupPermissions['user']['createtalk'] = true;
$wgGroupPermissions['user']['move'] = false;
$wgGroupPermissions['user']['upload'] = false;
$wgGroupPermissions['user']['reupload'] = false;
$wgGroupPermissions['bot']['createpage'] = true;
$wgGroupPermissions['bot']['upload'] = true;
$wgGroupPermissions['bot']['reupload'] = true;
$wgGroupPermissions['bot']['delete'] = true;
$wgGroupPermissions['bot']['editinterface'] = true;
$wgGroupPermissions['bot']['editsitecss'] = true;
$wgGroupPermissions['bot']['skipcaptcha'] = true;
$wgGroupPermissions['bot']['noratelimit'] = true;

// --- Spam: a question when an account is made, and when a new account adds a link

$wgCaptchaClass = 'QuestyCaptcha';
$wgCaptchaQuestions = [
    'What does the S in OSM stand for?' => ['street', 'Street'],
    'Which key says how many lanes a road has?' => ['lanes', 'lanes=*', 'lanes=']
];
$wgCaptchaTriggers['createaccount'] = true;
$wgCaptchaTriggers['addurl'] = true;
$wgCaptchaTriggers['badlogin'] = true;
$wgGroupPermissions['autoconfirmed']['skipcaptcha'] = true;
$wgAutoConfirmAge = 4 * 86400;
$wgAutoConfirmCount = 5;

// --- Running: caches in the database when the host has no APCu; nothing sent anywhere

$wgMainCacheType = function_exists('apcu_fetch') ? CACHE_ACCEL : CACHE_DB;
$wgParserCacheType = CACHE_DB;
$wgSessionCacheType = CACHE_DB;
$wgCacheDirectory = "$IP/cache";
$wgPingback = false;
$wgUseInstantCommons = false;
$wgAllowExternalImages = false;
$wgShowExceptionDetails = false;
$wgDeprecationReleaseLimit = '1.0';
error_reporting(E_ALL & ~E_DEPRECATED);

// the text every page is under, linked in its footer
$wgRightsUrl = 'https://github.com/MarcelMarzec/LaneStudio/blob/mm/lane-studio-main/LICENSE.md';
$wgRightsText = "Lane Studio's licence";
$wgFooterIcons['copyright'] = [];

// --- Footer: the website beside the privacy page (MediaWiki:Privacypage says where that is)

$wgHooks['SkinAddFooterLinks'][] = static function ($skin, string $key, array &$links) {
    if ($key !== 'places') return;
    $link = static fn (string $href, string $text) => MediaWiki\Html\Html::element('a', ['href' => $href], $text);
    $links += [
        'website' => $link('/', 'Lane Studio'),
        'editor' => $link('/editor/', 'Open the editor'),
        'github' => $link('https://github.com/MarcelMarzec/LaneStudio', 'GitHub')
    ];
};
