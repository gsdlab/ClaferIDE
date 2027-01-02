ClaferIDE
=========

##### v0.7.1

A web-based IDE for Clafer.

ClaferIDE is part of Clafer Tools.
Read more in the paper [Clafer Tools for Product Line Engineering](https://doi.org/10.1145/2499777.2499779).

### Live demo

* [ClaferIDE](https://wiselab.uwaterloo.ca/claferide/), with the wikis [Clafer Model Wiki](https://wiselab.uwaterloo.ca/modelwiki/), [Railway Wiki](https://wiselab.uwaterloo.ca/railwaywiki/), and [Traffic Lights Wiki](https://wiselab.uwaterloo.ca/trafficlightswiki/), whose buttons open their models in the web tools

If the demo is down or you encounter a bug, please email [Michał Antkiewicz](mailto:michal.antkiewicz@uwaterloo.ca).

### Background

See [clafer.org](http://clafer.org).

### Functions

* Provides a web-based IDE for modeling in Clafer.
* Provides an source code editor (ACE).
* Compiles the model to HTML for syntax highlighting and navigation via hyperlinks or error highlighting.
* Instantiates the model with `clafersg`, using automatic backend selection by default or explicit Alloy selection, and allows for global scope setting and requesting a next instance.
* Provides a set of predefined examples that can be compiled and instantiated.
* Temporal (behavioral) Clafer models can be edited and compiled, and `clafersg` gives their traces with Alloy (`auto` and `Alloy`) or Z3, with the buttons Next, Diff, Fork, Next Config, Check, TL, Reload and Clafer Model. With automatic backend selection, Fork, Next Config, TL and Clafer Model are disabled for a static model; Diff and Check work for both static and temporal models. With explicit Alloy selection, Clafer Model is also available for static models.

### Nature

ClaferIDE is a web-based application.
Its server side (implemented with `Node.js`) processes requests, runs the chosen back-end and passes back its output.
The client-side is implemented using `JavaScript/HTML` and handles all the IDE functionality.

Contributors
------------

* [Alexandr Murashkin](https://gsd.uwaterloo.ca/amurashk.html). Original developer.
* [Michał Antkiewicz](https://uwaterloo.ca/waterloo-intelligent-systems-engineering-lab/profiles/michal-antkiewicz). Research Engineer. Requirements, development, architecture, testing, technology transfer.
* [Kacper Bąk](https://kacper.me/). Developer. Migration to the Java compiler and solver, browser tests.
* [Eldar Khalilov](https://gsd.uwaterloo.ca/ekhalilov.html). Developer. Upgrade to 0.4.2 (replace XML with JSON, test suites).

Installation and running
------------------------

### Dependencies for running

* [Java](https://adoptium.net/) 21 or later
* [Clafer Tools](https://wiselab.uwaterloo.ca/clafer-tools-binary-distributions) 0.7.1: `claferc` and `clafersg`
  * can be from the binary distribution
* [Node.js](https://nodejs.org/), tested with v26
* Backends' dependencies must be satisfied. See the backend installation steps below.

### Installation

**Core**

1. Download (`git clone`) [ClaferIDE](https://github.com/gsdlab/ClaferIDE) to some directory `<target directory>`
2. Go to `<target directory>/ClaferIDE` and execute

```
git submodule init
git submodule update
```

This will install the platform.

After switching to another branch or release tag, execute `git submodule update` again.

3. Go to `<target directory>/ClaferIDE/Server` and execute

`npm install`

This will download all the required `Node.js` modules.

4. Install the backends `claferc`, `clafersg` into some location `<bin>` found on `PATH`. The backends in `Server/Backends/backends.json` run them from `PATH`.

The fastest way is to unzip a binary distribution into the folder `<bin>`.

See [Installing Backends](https://github.com/gsdlab/ClaferToolsUICommonPlatform#backends) for detailed steps.

### Settings

1. Make sure the port `8094` is free, or change the value of the key `port` in `Server/config.json`:
`"port" = "8094"` to any free one.

Optional limits and settings in `Server/config.json`:

* `allowedModelURLs`: prefixes of the URLs from which models can be opened with `?claferFileURL=...`, for example the ClaferWiki URL `http://<wiki host>:<wiki port>/clafer/`; opening models from URLs is disabled when the list is empty
* `maxSessions` (default 50): the maximum number of concurrent sessions
* `maxUploadSize` (default 16 MB): the maximum size of a submitted model or instance data
* `uploadsPerMinute` (30), `commandsPerMinute` (300), `pollsPerMinute` (600): rate limits per client IP address
* `trustProxy`: Express's `trust proxy` setting when running behind a reverse proxy (e.g., `"loopback"` or `1`), so that the rate limits apply per client

The environment variables `ALLOWED_MODEL_URLS` (URL prefixes separated by spaces) and `TRUST_PROXY` override `allowedModelURLs` and `trustProxy`, e.g., when running in a container.

All URLs of the tool are relative, so a reverse proxy can serve it under a path, e.g., with Apache: `ProxyPass /claferide/ http://127.0.0.1:8094/` and `RedirectMatch ^/claferide$ /claferide/` (the trailing slash is needed, otherwise the page's URLs would resolve against the server's root).

A model can import other models with `//# OPTIONS --import=...` (Clafer 0.5.4). Since a submitted model may come from anyone, the tool restricts its imports: only `.cfr` files: local files only from the tool's `Examples` folder (`--import=Examples/<file>.cfr`), and URLs only from public addresses and not served as web pages (e.g., `--import=https://example.org/models/design-space.cfr`). A model opened with `?claferFileURL=` imports relative to its URL, so a model next to it on the same server can be imported by its name; a server on a private address (e.g., a wiki on `localhost`) cannot serve imports. The buttons **URL** and **import** next to the example selector copy the selected example's URL (`<tool URL>/Examples/<file>.cfr`) and the line `//# OPTIONS --import=Examples/<file>.cfr`.

2. Make sure `claferc`, `clafersg`, `node`, and `java` are in `PATH` environment variables, so they can be executed without any path prefixes.

3. Running the following commands should produce the following results or later version:

`claferc --version`

> `claferc v0.7.1`

`clafersg --version`

> `clafersg v0.7.1.2027-01-01`

`java -version`

> `openjdk version "21"`

`node -v`

> `v26.11.1`

4. Make sure `uploads` folder is accessible for writing, since temporary files will be stored there.

5. If you use Shell scipts (`.sh`) for running, make sure the scripts have `Execute` permissions.

### Running

* To run the server in a standard mode, execute

```sh
cd <target directory>/ClaferIDE/Server/
node ClaferIDE.js
```

* If you use `Node Supervisor` under Linux, you can execute

```sh
cd <target directory>/ClaferIDE/Server/commons
chmod +x start.sh
./start.sh
```

Then you can go to any browser and type `http://localhost:[port]/` and open any Clafer file with objectives in it.

### Trying an Example

* Choose `Simple model of a Person` example in the dropdown box in the upper-left corner of the tool window.
* Press `Compile` button right in the front of the drop down list.
* Once you see the compilation is complete, go to `Solution Generator` view and press `Run` there (the default backend is `clafersg (auto)`, which chooses Choco-solver for static models, Z3 for static models with reals or doubles, and Alloy for temporal models; `clafersg (Choco-solver)`, `clafersg (Alloy)` and `clafersg (Z3)` select a backend).
* The `Output` view should print the first generated instance.

### Important: Branches must correspond

All related projects are following the *simultaneous release model*.
Releases are tagged with the same version number in the repositories of all the tools, and the branch `master`
contains the latest release and the changes made since.
When building the tools, check out the same release tag in all the repositories, or `master` in all of them.
The releases are guaranteed to work well together.

Need help?
==========

* Visit [language's website](http://clafer.org).
* Report issues to [issue tracker](https://github.com/gsdlab/ClaferIDE/issues)

### Java compiler (0.6.1)

The server uses `claferc` from the Clafer Tools 0.7.1 Java bundle for compilation and its startup version check. Update submodules together with the application and put the tools on `PATH`. For an older Haskell compiler, set `"compiler": "clafer"` in `Server/config.json`.

The `clafersg` backend reads `.cfr` directly, so it requires no generated JavaScript. The Alloy selection also runs `clafersg`, with `--backend alloy --repl`; `claferIG` is no longer required. Existing `alloyIG` selections and compiler scope-strategy forwarding are preserved. This requires Clafer Tools 0.6.1 with static Alloy and solver compiler-option support.


### Java server smoke coverage

The smoke suite starts the actual Express server and runs Java `claferc`, `clafersg`, Graphviz and a Chromium browser. It checks compilation formats, file imports/uploads/downloads, static instances, temporal traces, both graphs, session isolation and recovery after invalid input. The browser compiles, runs the native solver and recovers from a compilation error.

Install Java 21+, Node 24+, Graphviz and the Java compiler/solver launchers with their companion jars. From `Server`, run `npm ci` and `npx playwright install --with-deps chromium`, then `CLAFER_TOOLS=/path/to/java-tools npm run test:smoke`. `npm test` runs the shared platform tests. CI runs `npm test` on every pull request; the smoke suite runs in the integration CI of the `clafer-tools` repository, with the Java tools at the revision its submodule pointers name.

The server runs with an isolated command path and tested, failing traps for `clafer` and `claferIG`. It exercises both automatic backend selection and explicit Java Alloy, including static instances and temporal controls. CI retains browser traces, screenshots and server logs for failures.
