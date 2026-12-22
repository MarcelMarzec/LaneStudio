/* eslint-disable no-console */
import fs from 'node:fs';
import { styleText } from 'node:util';
import postcss from 'postcss';
import prepend from 'postcss-prefix-selector';
import autoprefixer from 'autoprefixer';

let _currBuild = null;

// if called directly, do the thing.
if (process.argv[1].indexOf('build_css.js') > -1) {
  buildCSS();
}


export function buildCSS() {
  if (_currBuild) return _currBuild;

  const START = '🏗   ' + styleText('yellow', 'Building css...');
  const END = '👍  ' + styleText('green', 'css built');

  console.log('');
  console.log(START);
  console.time(END);

  return _currBuild =
    Promise.resolve()
      .then(() => buildBundle('css/**/*.css', 'dist/iD.css'))
      .then(() => buildBundle('css-lanes/**/*.css', 'dist/lanes.css'))
      // Lane Studio's font, which lanes.css loads
      .then(() => fs.cpSync('css-lanes/fonts', 'dist/fonts', { recursive: true }))
      .then(() => {
        console.timeEnd(END);
        console.log('');
        _currBuild = null;
      })
      .catch(err => {
        console.error(err);
        console.log('');
        _currBuild = null;
        process.exit(1);
      });
}


// concatenate the css files matching `pattern` and post-process them into `output`
function buildBundle(pattern, output) {
  return Promise.resolve()
    .then(() => fs.globSync(pattern))
    .then(files => doConcat(files.sort(), output))
    .then(() => {
      const css = fs.readFileSync(output, 'utf8');
      return postcss([
          autoprefixer,
          duplicateDarkMode,
          prepend({ prefix: '.ideditor', exclude: [ /^\.ideditor(\[.*?\])*/ ] })
        ])
        .process(css, { from: output, to: output });
    })
    .then(result => fs.writeFileSync(output, result.css));
}


async function doConcat(files, output) {
  const buffers = await Promise.all(
    files.map((file) => fs.promises.readFile(file))
  );
  await fs.promises.writeFile(output, Buffer.concat(buffers));
}


function duplicateDarkMode() {
  return {
    postcssPlugin: 'duplicate-from-media',
    Once(root) {
      root.walkAtRules('media', atRule => {
        if (atRule.params !== '(prefers-color-scheme: dark)') return;
        atRule.walkRules(rule => {
          const cloned = rule.clone();
          rule.selector += ':not(.theme-light)';
          cloned.selector += '.theme-dark';
          atRule.parent.insertBefore(atRule, cloned);
        });
      });
    }
  };
}
duplicateDarkMode.postcss = true;
