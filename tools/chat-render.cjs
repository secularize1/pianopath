// Bundle with esbuild for the website and offline package.
const md = require('markdown-it')({html:false,breaks:true})
  .disable(['image','link','autolink'])
  .use(require('@vscode/markdown-it-katex').default,{
    output:'mathml',trust:false,throwOnError:false,maxExpand:200,maxSize:12
  });
window.renderPianoMarkdown = text => md.render(text);
