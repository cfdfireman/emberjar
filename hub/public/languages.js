// Every programming language with its sources: the reference, the maker's own guide or book, its docs on GitHub, and a short overview.
// The page shows this list and the server reads from it. A line is: name | library | other names | overview | reference | more sources.
// The overviews are those of Learn X in Y Minutes. All of these sites and repositories let programs read them.
const X = 'https://learnxinyminutes.com/', MS = 'https://learn.microsoft.com/en-us/', GH = 'https://github.com/'
const LISTED = `
Languages
Ada | ada | | ada | https://learn.adacore.com/
Bash | bash | shell, sh | bash | devdocs:bash | guide: BashGuide: https://mywiki.wooledge.org/BashGuide; style: Google's style guide: https://google.github.io/styleguide/shellguide.html
C | c | | c | devdocs:c | guide: Beej's guide: https://beej.us/guide/bgc/html/split/; faq: C FAQ: https://c-faq.com/
C# | csharp | c#, cs, c-sharp | csharp | ${MS}dotnet/csharp/
C++ | cpp | c++, cplusplus, cxx | c++ | devdocs:cpp | learn: LearnCpp: https://www.learncpp.com/; guidelines: C++ Core Guidelines: https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines; faq: ISO C++ FAQ: https://isocpp.org/wiki/faq/
Clojure | clojure | clj | clojure | devdocs:clojure
COBOL | cobol | gnucobol | cobol | devdocs:gnu_cobol
CoffeeScript | coffeescript | | coffeescript | devdocs:coffeescript
ColdFusion | coldfusion | cfml | coldfusion | devdocs:coldfusion
Common Lisp | common-lisp | lisp, commonlisp, cl | common-lisp | https://lispcookbook.github.io/cl-cookbook/
Crystal | crystal | | crystal | devdocs:crystal | book: Crystal book: https://crystal-lang.org/reference/latest/
D | d | dlang | d | devdocs:d | spec: Specification: https://dlang.org/spec/; tour: Tour of D: https://tour.dlang.org/
Dart | dart | | dart | devdocs:dart | guide: Language guide: https://dart.dev/language; effective: Effective Dart: https://dart.dev/effective-dart
Elixir | elixir | | elixir | devdocs:elixir
Elm | elm | | elm | https://guide.elm-lang.org/
Emacs Lisp | elisp | emacs-lisp | elisp | devdocs:elisp
Erlang | erlang | | erlang | devdocs:erlang | guide: System guide: ${GH}erlang/otp/tree/master/system/doc
F# | fsharp | f#, f-sharp | fsharp | ${MS}dotnet/fsharp/ | guide: F# for Fun and Profit: https://fsharpforfunandprofit.com/
Fish | fish | | fish | devdocs:fish
Fortran | fortran | gfortran | fortran | devdocs:gnu_fortran | learn: Fortran-lang: https://fortran-lang.org/learn/
GDScript | gdscript | | gdscript | https://docs.godotengine.org/en/stable/tutorials/scripting/gdscript/
Gleam | gleam | | gleam | https://tour.gleam.run/everything/
Go | go | golang | go | devdocs:go | doc: Go documentation: https://go.dev/doc/; spec: Specification: https://go.dev/ref/spec; example: Go by Example: https://gobyexample.com/
Groovy | groovy | | groovy | devdocs:groovy
Haskell | haskell | hs | haskell | devdocs:haskell | wiki: Haskell wikibook: https://en.wikibooks.org/wiki/Haskell
Haxe | haxe | | haxe | devdocs:haxe
Java | java | jdk, openjdk | java | devdocs:openjdk | learn: Learn Java: https://dev.java/learn/; tutorial: Java tutorials: https://docs.oracle.com/javase/tutorial/
JavaScript | javascript | js, ecmascript | javascript | devdocs:javascript | tutorial: The Modern JavaScript Tutorial: https://javascript.info/
Julia | julia | | julia | devdocs:julia | manual: Manual: ${GH}JuliaLang/julia/tree/master/doc/src/manual
Kotlin | kotlin | kt | kotlin | devdocs:kotlin | guide: Kotlin's own docs: ${GH}JetBrains/kotlin-web-site/tree/master/docs/topics
Lua | lua | | lua | devdocs:lua | wiki: Lua-users wiki: http://lua-users.org/wiki/
MATLAB and Octave | octave | matlab | matlab | devdocs:octave
Mojo | mojo | | | https://mojolang.org/docs/manual/
Nim | nim | | nim | devdocs:nim
Nix | nix | | nix | devdocs:nix | guide: nix.dev: https://nix.dev/
Nushell | nushell | nu | | devdocs:nushell | book: Nushell book: https://www.nushell.sh/book/
Objective-C | objective-c | objc, obj-c, objectivec | objective-c | https://google.github.io/styleguide/objcguide.html
OCaml | ocaml | | ocaml | devdocs:ocaml | learn: Learn OCaml: https://ocaml.org/docs
Odin | odin | | odin | https://odin-lang.org/docs/
Pascal | pascal | freepascal, delphi, object-pascal | pascal | https://wiki.freepascal.org/
Perl | perl | | perl | devdocs:perl
PHP | php | | php | devdocs:php | right: PHP: The Right Way: https://phptherightway.com/
Pony | pony | | | devdocs:pony
PowerShell | powershell | pwsh, ps1 | powershell | devdocs:powershell | guide: Microsoft's guide: ${GH}MicrosoftDocs/PowerShell-Docs/tree/main/reference/docs-conceptual
Prolog | prolog | swi-prolog | prolog |
PureScript | purescript | | purescript | ${GH}purescript/documentation
Python | python | py, python3 | python | devdocs:python | guide: Hitchhiker's Guide to Python: https://docs.python-guide.org/
R | r | rlang | r | devdocs:r | science: R for Data Science: https://r4ds.hadley.nz/; advanced: Advanced R: https://adv-r.hadley.nz/
Racket | racket | | racket | https://docs.racket-lang.org/guide/ | reference: Reference: https://docs.racket-lang.org/reference/
Raku | raku | perl6 | raku | https://docs.raku.org/
Ruby | ruby | rb | ruby | devdocs:ruby | style: Ruby style guide: https://rubystyle.guide/
Rust | rust | rs | rust | devdocs:rust | book: The Rust Book: https://doc.rust-lang.org/book/print.html; example: Rust by Example: https://doc.rust-lang.org/rust-by-example/print.html; reference: The Rust Reference: https://doc.rust-lang.org/reference/print.html; nomicon: The Rustonomicon: https://doc.rust-lang.org/nomicon/print.html
Scala | scala | | scala | devdocs:scala | book: Scala 3 book: https://docs.scala-lang.org/scala3/book/
Scheme | scheme | guile | scheme | https://doc.guix.gnu.org/guile/latest/en/html_node/
Solidity | solidity | sol | solidity | https://docs.soliditylang.org/en/latest/ | example: Solidity by Example: ${GH}solidity-by-example/solidity-by-example.github.io
Swift | swift | swiftlang | swift | ${GH}swiftlang/swift-book/tree/main/TSPL.docc | evolution: Swift Evolution: ${GH}swiftlang/swift-evolution
Tcl | tcl | tcl_tk, tk | tcl | devdocs:tcl_tk
TypeScript | typescript | ts | typescript | devdocs:typescript | handbook: Handbook: https://www.typescriptlang.org/docs/handbook/
V | v | vlang | v | https://docs.vlang.io/
Visual Basic | visual-basic | vb, vb.net, visualbasic | visualbasic | ${MS}dotnet/visual-basic/
Zig | zig | ziglang | zig | devdocs:zig | reference: Newest reference: https://ziglang.org/documentation/master/; guide: zig.guide: https://zig.guide/
Zsh | zsh | | | devdocs:zsh
Web, data and markup
HTML | html | html5 | html | devdocs:html | learn: Learn HTML: https://web.dev/learn/html/
CSS | css | css3 | css | devdocs:css | learn: Learn CSS: https://web.dev/learn/css/
Sass | sass | scss | sass | devdocs:sass | guide: Sass documentation: https://sass-lang.com/documentation/
Less | less | | less | devdocs:less
SVG | svg | | | devdocs:svg
XSLT and XPath | xslt_xpath | xslt, xpath | xml | devdocs:xslt_xpath
Web APIs | dom | web-api, webapi, web-apis | | devdocs:dom
WebAssembly | webassembly | wasm, wat | wasm | https://developer.mozilla.org/en-US/docs/WebAssembly | spec: Specification: https://webassembly.github.io/spec/core/
SQL (PostgreSQL) | postgresql | sql, postgres, psql | sql | devdocs:postgresql
SQL (SQLite) | sqlite | sqlite3 | | devdocs:sqlite
LaTeX | latex | tex | latex | devdocs:latex | learn: Learn LaTeX: https://www.learnlatex.org/en/
Markdown | markdown | md | markdown | devdocs:markdown
Typst | typst | | | devdocs:typst
jq | jq | | jq | devdocs:jq
Graphics
WebGL | webgl | webgl1 | | https://webglfundamentals.org/webgl/lessons/ | spec: Specification: https://registry.khronos.org/webgl/specs/latest/1.0/
WebGL2 | webgl2 | | | https://webgl2fundamentals.org/webgl/lessons/ | spec: Specification: https://registry.khronos.org/webgl/specs/latest/2.0/
WebGPU | webgpu | | | https://webgpufundamentals.org/webgpu/lessons/ | spec: Specification: https://www.w3.org/TR/webgpu/; native: Learn WebGPU for C++: https://eliemichel.github.io/LearnWebGPU/
WGSL | wgsl | | | https://www.w3.org/TR/WGSL/ | tour: Tour of WGSL: https://google.github.io/tour-of-wgsl/
OpenGL and GLSL | opengl | glsl, gl | opengl | devdocs:opengl
HLSL | hlsl | | | ${GH}MicrosoftDocs/win32/tree/docs/desktop-src/direct3dhlsl
Vulkan | vulkan | | | devdocs:vulkan | guide: Vulkan Guide: https://docs.vulkan.org/guide/latest/
Platforms
.NET | dotnet | .net, net-core, dotnet-core | | ${MS}dotnet/core/ | standard: .NET fundamentals: ${MS}dotnet/standard/; aspnet: ASP.NET Core: ${GH}dotnet/AspNetCore.Docs/tree/main/aspnetcore/fundamentals
Overviews only
${'APL awk Chapel Chicken Cypher Factor Forth Hack HCL Hy Inform7 Janet Jsonnet Lean4 LiveScript Make Mercury MIPS MoonScript PCRE Processing QML Reason Red ReScript Self Smalltalk SNOBOL Standard-ML Tcsh TOML Vala Vim Vimscript Wolfram YAML'.split(' ').map(n => `${n.replace('-', ' ')} | ${n.toLowerCase()} | | ${n.toLowerCase()} |`).join('\n')}
`
const cells = line => line.split('|').map(c => c.trim())
export const LANGUAGES = []
let group = ''
for (const line of LISTED.trim().split('\n')) {
  if (!line.includes('|')) { group = line; continue }
  const [name, library, also, overview, main = '', more = ''] = cells(line), short = overview && { title: 'Overview', source: `${X}${overview}/` }
  const sources = []
  if (main) sources.push({ library, title: 'Reference', source: main })
  for (const m of more ? more.split('; ') : []) { const [key, title, ...at] = m.split(': '); const source = at.pop(); sources.push({ library: `${library}/${key}`, title: [title, ...at].join(': '), source }) }
  if (short) sources.push({ library: main ? `${library}/overview` : library, ...short })
  LANGUAGES.push({ name, group, library, also: also ? also.split(', ') : [], sources })
}
const BY = new Map(LANGUAGES.flatMap(l => [l.library, ...l.also].map(n => [n, l])))
/** The language that goes by a name, such as C#, golang or js, or undefined. */
export const languageOf = name => BY.get(String(name ?? '').trim().toLowerCase())
/** How many of a language's sources are in the library, and how many of these can be searched. */
export function hasOf(language, docs) {
  const all = language.sources.map(s => docs.filter(d => d.library === s.library))
  return { of: all.length, here: all.filter(d => d.length > 0).length, read: all.filter(d => d.some(x => x.last !== null)).length }
}
