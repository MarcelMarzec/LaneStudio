<?php
// Settings for rendering reports sent from the editor's Report pane (/report). Copy this file to config.php beside it
// ON THE SERVER and fill it in. config.php is never committed or deployed (it holds the GitHub token); see
// docs/develop/Reports.md.

return [
    // A fine-grained GitHub token that may open issues on the repository: github.com → Settings → Developer settings →
    // Fine-grained tokens → Generate, Repository access: Only select repositories → LaneStudio, Permissions: Issues →
    // Read and write. Each report becomes an issue labelled `rendering`, assigned to the developer below and to the
    // reporter where GitHub allows it. Without a token, the editor offers GitHub's own issue form instead.
    'github_token' => '',

    // The repository reports go to, and who every report is assigned to
    'repository' => 'MarcelMarzec/LaneStudio',
    'assignee' => 'MarcelMarzec',

    // How many reports one address may send: an hour, and a day
    'per_hour' => 5,
    'per_day' => 20,
];
