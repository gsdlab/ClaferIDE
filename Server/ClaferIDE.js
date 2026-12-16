/*
Copyright (C) 2012 - 2014 Alexander Murashkin, Neil Redman <http://gsd.uwaterloo.ca>

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
var url = require("url");
var fs = require("fs");
var path = require('path');
var express = require('express');
var spawn = require('child_process').spawn;    

var config = require('./config.json');
var backendConfig = require('./Backends/backends.json');
var formatConfig = require('./Formats/formats.json');

var lib = require("./commons/common_lib");
var core = require("./commons/core_lib");

/*  Rate Limiter */
//var rate            = require('express-rate/lib/rate'),
//  redis     = require('redis'),
//  client      = redis.createClient();

//var redisHandler = new rate.Redis.RedisRateHandler({client: client});
//var commandMiddleware = rate.middleware({handler: redisHandler, interval: config.commandLimitingRate.interval, limit: config.commandLimitingRate.limit}); // limiting command sending
//var pollingMiddleware = rate.middleware({handler: redisHandler, interval: config.pollingLimitingRate.interval, limit: config.pollingLimitingRate.limit}); // limiting polling
//var fileMiddleware = rate.middleware({handler: redisHandler, interval: config.fileRequestLimitingRate.interval, limit: config.fileRequestLimitingRate.limit}); // limiting requesting files

/* ----- */

var port = config.port;

var server = express();

lib.configureServer(server);

//-------------------------------------------------
// Standard GET request
//-------------------------------------------------
// Response: File contents
server.get('/', /*fileMiddleware, */ function(req, res) {
    res.writeHead(200, { "Content-Type": "text/html"});    
    res.end(lib.getMainHTML());

});

//server.get('/commons/Client/:file', function(req, res) {
//    res.sendfile('commons/Client/' + req.params.file);
//});

//server.get('/commons/Client/modules/:file', function(req, res) {
//    res.sendfile('commons/Client/modules/' + req.params.file);
//});

//-------------------------------------------------
// File requests
//-------------------------------------------------

server.get('/Examples/:file', /* fileMiddleware,*/ function(req, res) {
    res.sendFile('Examples/' + req.params.file, { root: __dirname });
});

server.get('/Backends/:file', /*fileMiddleware,*/ function(req, res) {
    res.sendFile('Backends/' + req.params.file, { root: __dirname });
});

server.get('/Formats/:file', /*fileMiddleware,*/ function(req, res) {
    res.sendFile('Formats/' + req.params.file, { root: __dirname });
});

server.get('/htmlwrapper', /*fileMiddleware,*/ function(req, res) {
    res.sendFile("commons/Client/compiler_html_wrapper.html", { root: __dirname });
});

//------------------- save format request --------------------------
server.get('/saveformat', /*fileMiddleware, */function(req, res) {
    
    if (!req.query.windowKey)
    {
        res.writeHead(400, { "Content-Type": "text/plain"});
        res.end("Error: No session");
        return;
    }

    core.logSpecific("Save format request", req.query.windowKey);

    var process = core.getProcess(req.query.windowKey);
    if (process == null)
    {
        res.writeHead(400, { "Content-Type": "text/html"});    
        res.end("The process has already been ended before");        
        return;
    }

    var formatId = req.query.fileid;
    var found = false;
    var result = null;
    var suffix = "";
            // looking for a backend

    for (var j = 0; j < process.compiled_formats.length; j++)
    {
        if (process.compiled_formats[j].id == formatId)
        {
            found = true;
            result = process.compiled_formats[j].result;
            suffix = process.compiled_formats[j].fileSuffix;
            break;
        }
    }

    if (!found)
    {
        core.logSpecific("Error: Format was not found within the process", req.query.windowKey);
        res.writeHead(400, { "Content-Type": "text/html"});    
        res.end("Error: Could not find the format within a process data by its submitted id");
        return;
    }
        
    res.writeHead(200, { "Content-Type": "text/plain",
                                 "Content-Disposition": "attachment; filename=compiled" + suffix});
    res.end(result);
});

//-------------------------------------------------
//  Command Requests
//-------------------------------------------------

// Draws a graph of a session as SVG, with Graphviz
var sendGraph = function(file, req, res)
{
    var svg = "";
    // about the size of the text of the other windows: the default of 14pt is 19px
    var dot = spawn("dot", ["-Tsvg", "-Gfontsize=9", "-Nfontsize=9", "-Efontsize=9", file]);

    dot.on('error', function (err){
        core.logSpecific('ERROR: Cannot run Graphviz: ' + err.message, req.body.windowKey);
        res.writeHead(500, { "Content-Type": "text/plain"});
        res.end("Error: Cannot run Graphviz.");
    });

    dot.stdout.on("data", function(data) {
        svg += data;
    });

    dot.on("close", function(code) {
        if (res.headersSent)
            return;

        res.writeHead(code == 0 ? 200 : 500, { "Content-Type": "text/plain"});
        res.end(code == 0 ? svg : "Error: Cannot draw the graph.");
    });
};

/* The graph of the compiled model */
server.post('/modelgraph', function(req, res)
{
    var process = core.getProcess(req.body.windowKey);
    if (process == null)
    {
        res.writeHead(404, { "Content-Type": "text/plain"});
        res.end("Error: the requested process is not found.");
        return;
    }

    var graph = (process.compiled_formats || []).find(function(format) { return format.id === "graph"; });
    if (!process.compiler_completed || !graph || graph.message !== "OK")
    {
        res.status(409).send("Compile a valid model before requesting its graph.");
        return;
    }
    sendGraph(process.file + ".dot", req, res);
});

/* The graph of the latest solution: the solution generator saves it as Graphviz */
server.post('/solutiongraph', function(req, res)
{
    var process = core.getProcess(req.body.windowKey);
    if (process == null)
    {
        res.writeHead(404, { "Content-Type": "text/plain"});
        res.end("Error: the requested process is not found.");
        return;
    }

    // the newest file, since the numbers of the solutions start again with each run
    var modified = function(file) {
        return fs.statSync(path.join(process.folder, file)).mtimeMs;
    };

    var graphs = fs.readdirSync(process.folder).filter(function(file) {
        return /\.cfr\.[0-9]+\.dot$/.test(file);
    });

    var latest = graphs.reduce(function(best, file) {
        return best == "" || modified(file) > modified(best) ? file : best;
    }, "");

    if (latest == "")
    {
        res.writeHead(404, { "Content-Type": "text/plain"});
        res.end("Error: there is no solution yet.");
        return;
    }

    sendGraph(path.join(process.folder, latest), req, res);
});

/* Controlling Solution Generators */
server.post('/control', /*commandMiddleware, */function(req, res)
{

    var settings = new Object();
    settings.onData = function(data, backend){
        var process = core.getProcess(req.body.windowKey);
        if (process != null)
        {
            if (!process.completed)
            {
                if (process.ig_just_started)
                {
                    // if the backend supports production of the scope file, then send this command
                    // the command will be handled after the initial processing in any case
                    process.ig_just_started = false;
                    lib.produceScopes(process, backend);

                    if (backend.start_command)
                    {
                        process.tool.stdin.write(backend.start_command);
                    }
                }

                process.freshData += data;
            }
        }
    };
    settings.onError = function(data, backend){
        var process = core.getProcess(req.body.windowKey);
        if (process != null)
        {
            if (!process.completed)
            {
                process.freshData += data;
            }
        }
    };

    lib.handleControlRequest(req, res, settings);
});

/*
 * "Compile" command
 * This is related to any time of submissions done using the Input view: compiling a file, example or text, etc.
 */
server.post('/upload', /*commandMiddleware, */function(req, res, next) 
{
    lib.handleUploads(req, res, next, fileReady, true);

    function fileReady(process)
    {
        // Solver completion belongs to the solver, including when it closes
        // during a recompilation. Only the current compiler callback is ready.
        process.compiler_completed = false;

        var loadExampleInEditor = req.body.loadExampleInEditor;
        if (process.loadedViaURL)
        {
            loadExampleInEditor = true;
        }

        // read the contents of the uploaded file
        fs.readFile(process.file + ".cfr", function (err, data) {

            if (err)
            {
                res.writeHead(500, { "Content-Type": "text/html"});
                res.end("Error while reading the file: " + err);
                return;
            }

            var file_contents;
            if(data)
                file_contents = data.toString();
            else
            {
                res.writeHead(500, { "Content-Type": "text/html"});
                res.end("Could not read the target file contents");
                return;
            }
            
            core.logSpecific("Compiling...", req.body.windowKey);

            var ss = "--ss=none";

            core.logSpecific(req.body.ss, req.body.windowKey);

            if (req.body.ss == "simple")
            {
                ss = "--ss=simple";
            }
            else if (req.body.ss == "full")
            {
                ss = "--ss=full";
            }

            var specifiedArgs = []; // core.filterArgs(req.body.args);
            var genericArgs = [ss, process.file + ".cfr"];

            process.ss = ss; // saving the scope strategy

            if (loadExampleInEditor)
                process.model = file_contents;
            else
                process.model = "";                                   

            lib.runClaferCompiler(req.body.windowKey, specifiedArgs, genericArgs, function(){
                process.compiler_completed = true;
                process.mode_completed = true;
            });

            core.timeoutProcessSetPing(process);

            res.writeHead(200, { "Content-Type": "text/html"});
            res.end("OK"); // we have to return a response right a way to avoid confusion.               
        });
    }
});

/* =============================================== */
// POLLING Requests
/* ------------------------------------------*/

/*
 * Handle Polling
 * The client will poll the server to get the latest updates or the final result
 * Polling is implemented to solve the browser timeout problem.
 * Moreover, this helps to control the execution of a tool: to stop, or to get intermediate results.
 * An alternative way might be to create a web socket
 */

server.post('/poll', /*pollingMiddleware,*/ function(req, res, next)
{
    var process = core.getProcess(req.body.windowKey);
    if (process == null)
    {
        res.writeHead(404, { "Content-Type": "application/json"});
        res.end('{"message": "Error: the requested process is not found."}');     
        // clearing part
        core.cleanProcesses();
        core.logSpecific("Client polled", req.body.windowKey);
        return;
    }

    if (req.body.command == "ping") // normal ping
    {               
        core.timeoutProcessClearPing(process);

        console.log(process.mode + "_" + process.mode_completed);

        var modeCompleted = process.mode === "compiler" ? process.compiler_completed : process.mode_completed;
        if (modeCompleted) // the execution of the current mode is completed
        {
            if (process.mode == "compiler") // if the mode completed is compilation
            {       

                res.writeHead(200, { "Content-Type": "application/json"});
                var jsonObj = JSON.parse(process.compiler_result);
                jsonObj.compiled_formats = process.compiled_formats;
                jsonObj.args = process.compiler_args;
                process.compiler_args = "";
                jsonObj.scopes = "";
                jsonObj.model = process.model;
                jsonObj.compiler_message = process.compiler_message;
                // temporal models are solved with Alloy, by clafersg and by claferIG
                jsonObj.temporal = lib.isTemporalModel(process);
                res.end(JSON.stringify(jsonObj));

                process.mode = "ig";
                process.mode_completed = false;
            }
            else
            {
                var currentResult = "";

                if (process.freshData != "")
                {
                    currentResult += process.freshData;
                    process.freshData = "";
                }

                if (process.freshError != "")
                {
                    currentResult += process.freshError;
                    process.freshError = "";
                }                    

                res.writeHead(200, { "Content-Type": "application/json"});

                var jsonObj = new Object();
                jsonObj.message = currentResult;
                jsonObj.ig_args = process.ig_args;
                process.ig_args = "";
                jsonObj.scopes = "";
                jsonObj.completed = true;
                res.end(JSON.stringify(jsonObj));
            }

            // if mode is completed, then the tool is not busy anymore, so now it's time to 
            // set inactivity timeout

            core.timeoutProcessClearInactivity(process);
            core.timeoutProcessSetInactivity(process);
        }   
        else // still working
        {
            core.timeoutProcessSetPing(process);

            if (process.mode == "compiler") // if the mode completed is compilation
            {
                res.writeHead(200, { "Content-Type": "application/json"});
                var jsonObj = new Object();
                jsonObj.message = "Working";
                jsonObj.args = process.compiler_args;
                process.compiler_args = "";
                res.end(JSON.stringify(jsonObj));
            }
            else
            {
                if (!process.producedScopes)
                {
                    var scopesFileName = process.file + ".cfr-scope";
                    console.log(scopesFileName);
                    fs.readFile(scopesFileName, function (err, data) {
                        if (!err)
                        {
                            var process = core.getProcess(req.body.windowKey);
                            if (process != null)
                            {
                                process.scopes = data.toString();    
                                process.producedScopes = true;                                    
                            }

                            // removing the file from the system. 
                            fs.unlink(scopesFileName, function (err){
                                // nothing
                            });
                        }
                    });
                }

                var currentResult = "";

                if (process.freshData != "")
                {
                    currentResult += process.freshData;
                    process.freshData = "";
                }

                if (process.freshError != "")
                {
                    currentResult += process.freshError;
                    process.freshError = "";
                }                    

                res.writeHead(200, { "Content-Type": "application/json"});

                var jsonObj = new Object();
                jsonObj.message = currentResult;
                jsonObj.ig_args = process.ig_args;
                process.ig_args = "";
                jsonObj.scopes = process.scopes;

                process.scopes = "";

                jsonObj.completed = false;
                res.end(JSON.stringify(jsonObj));
            }
        }
    }
    else // if it is cancel
    {
        process.toKill = true;
        core.timeoutProcessClearPing(process);

        // starting inactivity timer
        core.timeoutProcessClearInactivity(process);
        core.timeoutProcessSetInactivity(process);

        res.writeHead(200, { "Content-Type": "application/json"});

        var jsonObj = new Object();
        jsonObj.message = "Cancelled";
        jsonObj.scopes = "";
        jsonObj.compiler_message = "Cancelled compilation";
        jsonObj.completed = true;
        res.end(JSON.stringify(jsonObj));

        core.logSpecific("Cancelled: " + process.toKill, req.body.windowKey);
    }
    
    // clearing part
    core.cleanProcesses();
    core.logSpecific("Client polled", req.body.windowKey);
    
});

server.get('/initdata', /*commandMiddleware,*/ function(req, res)
{
    core.logSpecific("Initialization data request", req.body.windowKey);

    res.writeHead(200, { "Content-Type": "application/json"});

    var jsonObj = new Object();
    jsonObj.versions = core.getDependencyVersionsText();
    jsonObj.version = core.getVersion();
    jsonObj.title = core.getTitle();
    res.end(JSON.stringify(jsonObj));
});

/*
 * Catch all the rest. Error reporting for unknown routes
 */
server.use(function(req, res, next)
{
    core.logSpecific(req.url, null);
    res.status(404).send("Sorry can't find that!");
});

lib.addErrorHandler(server);

//================================================================
// Initialization Code
//================================================================

core.logNormal('===============================');
core.logNormal('| ' + core.getTitle() + ' ' + core.getVersion() + ' |');
core.logNormal('===============================');

core.addDependency("clafer", ["-V"], "Clafer Compiler", true);
core.addDependency("java", ["-version"], "Java", true);

var dirReplacementMap = [
        {
            "needle": "$dirname$", 
            "replacement": __dirname + "/Backends"
        }
    ];

for (var i = 0; i < backendConfig.backends.length; i++)
{
    core.addDependency(backendConfig.backends[i].tool, core.replaceTemplateList(backendConfig.backends[i].tool_version_args, dirReplacementMap), backendConfig.backends[i].label, false);
}

core.runWithDependencyCheck(function(){
    server.listen(port);
    core.logNormal('======================================');
    core.logNormal('Ready. Listening on port ' + port);        
});
