<?php
// Settings for rendering reports sent from the editor's Report pane (/report). Copy this file to config.php beside it
// ON THE SERVER and fill it in. config.php is never committed or deployed (it holds the GitHub token); see
// docs/develop/Reports.md.

return [
    // A fine-grained GitHub token that may open issues on MarcelMarzec/LaneStudio: github.com → Settings → Developer
    // settings → Fine-grained tokens → Generate, Repository access: Only select repositories → LaneStudio,
    // Permissions: Issues → Read and write. With it, each report becomes an issue labelled `rendering`, assigned to
    // the developer. Leave it empty to have reports emailed instead.
    'github_token' => '',

    // Where reports are emailed when there is no token, or GitHub can't be reached
    'email' => 'rendering@lanestudio.marcelmarzec.com',
    // The address they are sent from: a mailbox on this host, so the mail isn't taken for spam
    'from' => 'reports@lanestudio.marcelmarzec.com',

    // How many reports one address may send: an hour, and a day
    'per_hour' => 5,
    'per_day' => 20,
];
