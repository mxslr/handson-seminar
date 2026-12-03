/* The tutorial, step by step. */
(function () {
  "use strict";

  const BODY = '{"study_hours_per_week":12,"practice_exam_score":80,"labs_completed":18,"experience_months":6,"exam_level":"associate"}';

  window.REPO = "https://github.com/mxslr/handson-seminar";

  window.CHAPTERS = ["Get the project", "Meet the model", "Run the API", "Use it"];

  window.STEPS = [
    {
      id: "clone", chapter: 0, app: "terminal",
      title: "Clone the project",
      hint: "Download the project from GitHub.",
      cards: [{ id: "clone", win: "git clone https://github.com/mxslr/handson-seminar.git" }],
      takeaway: "The code and the trained model are on your laptop now.",
      help: ["git"],
    },
    {
      id: "cd", chapter: 0, app: "terminal",
      title: "Open the folder",
      hint: "Go into the project folder.",
      cards: [{ id: "cd", win: "cd handson-seminar" }],
      takeaway: "Every next command runs inside this folder.",
    },
    {
      id: "venv", chapter: 0, app: "terminal",
      title: "Create an environment",
      hint: "Make a separate space for this project's packages.",
      cards: [{ id: "venv", win: "python -m venv .venv", mac: "python3 -m venv .venv" }],
      takeaway: "This project's packages stay apart from your other projects.",
      help: ["python"],
    },
    {
      id: "activate", chapter: 0, app: "terminal",
      title: "Activate it",
      hint: "Turn the environment on.",
      cards: [{ id: "activate", win: ".\\.venv\\Scripts\\Activate.ps1", mac: "source .venv/bin/activate" }],
      takeaway: "(.venv) at the start of the line means it is on.",
      help: ["policy"],
    },
    {
      id: "pip", chapter: 0, app: "terminal",
      title: "Install packages",
      hint: "Install everything the API needs.",
      cards: [{ id: "pip", win: "pip install -r requirements.txt" }],
      takeaway: "Everyone gets the same versions, listed in requirements.txt.",
      help: ["version"],
    },
    {
      id: "train", chapter: 1, app: "terminal",
      title: "Train the model",
      hint: "Train the model once and save it to a file.",
      cards: [{ id: "train", win: "python train_model.py" }],
      takeaway: "Training happens once. The API only loads the saved file.",
      help: ["module"],
    },
    {
      id: "contract", chapter: 1, app: "code",
      title: "Read the contract",
      hint: "Open app/schemas.py in the Explorer.",
      open: "app/schemas.py",
      marks: [
        { label: "Ranges", note: "Values outside these ranges get a 422 before the model runs.", test: (t) => /\b(ge|le)=/.test(t) && !/pass_probability/.test(t) },
        { label: "Allowed levels", note: "exam_level must be one of these three words.", test: (t) => /^ExamLevel = Literal/.test(t.trim()) },
        { label: "Response", note: "Every answer comes back in this shape.", test: (t, n, ctx) => n >= ctx.respStart && n <= ctx.respEnd },
      ],
      takeaway: "This file decides what the API accepts and what it sends back.",
    },
    {
      id: "serve", chapter: 2, app: "terminal",
      title: "Start the server",
      hint: "Load the model and listen on port 8000.",
      cards: [{ id: "uvicorn", win: "uvicorn app.main:app --reload" }],
      takeaway: "The model is loaded once and waits for requests.",
      help: ["port", "notfound"],
    },
    {
      id: "health", chapter: 2, app: "browser",
      title: "Check that it is alive",
      hint: "Open the health endpoint in the browser.",
      cards: [{ id: "url", url: true, win: "127.0.0.1:8000/health" }],
      takeaway: "A quick way to check that the server and the model are up.",
      help: ["refused"],
    },
    {
      id: "swagger", chapter: 2, app: "browser",
      title: "Try it in Swagger",
      hint: "Open the docs. Click POST /predict, then Try it out, then Execute.",
      cards: [{ id: "url", url: true, win: "127.0.0.1:8000/docs" }],
      takeaway: "FastAPI wrote these docs from your code.",
    },
    {
      id: "break", chapter: 2, app: "browser",
      title: "Break it on purpose",
      hint: "In the request body, change practice_exam_score to 150. Then Execute.",
      takeaway: "The model never saw that request. The contract stopped it.",
    },
    {
      id: "demo", chapter: 3, app: "browser",
      title: "Open the demo page",
      hint: "Open the demo, then move a slider.",
      cards: [{ id: "url", url: true, win: "127.0.0.1:8000/demo" }],
      takeaway: "Every slider release is one POST request to the same API.",
    },
    {
      id: "backend", chapter: 3, app: "terminal",
      title: "Start a backend",
      hint: "Open a new tab with +. Then start the backend there.",
      cards: [{ id: "cd", win: "cd handson-seminar" }, { id: "node", win: "node backend/server.js" }],
      takeaway: "Two servers now. The backend talks to the model API.",
      help: ["node"],
    },
    {
      id: "call", chapter: 3, app: "terminal",
      title: "Call the backend",
      hint: "Open one more tab with +. Then call the backend.",
      cards: [{
        id: "call",
        win: `Invoke-RestMethod -Uri http://127.0.0.1:3000/api/readiness -Method Post -ContentType "application/json" -Body '${BODY}'`,
        mac: `curl -X POST http://127.0.0.1:3000/api/readiness -H "Content-Type: application/json" -d '${BODY}'`,
      }],
      takeaway: "Business rules live in the backend. The model only gives a number.",
      help: ["gateway"],
    },
  ];

  /* The command that each terminal step expects, to keep steps in order. */
  window.COMMAND_STEP = { clone: 0, venv: 2, activate: 3, pip: 4, train: 5, uvicorn: 7, node: 12, call: 13 };

  window.HELP = {
    git: {
      title: "git is not recognized",
      error: {
        win: "git : The term 'git' is not recognized as the name of a cmdlet, function, script file, or operable program.",
        mac: "xcode-select: note: No developer tools were found, requesting install.",
      },
      fix: { win: "Install Git from git-scm.com, then open a new terminal.", mac: "Click Install in the window that opens, then run the command again." },
    },
    python: {
      title: "Python was not found",
      error: {
        win: "Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.",
        mac: "zsh: command not found: python3",
      },
      fix: { win: "Install Python 3.11 or newer from python.org. Tick Add python.exe to PATH, then open a new terminal.", mac: "Install Python 3.11 or newer from python.org, then open a new terminal." },
    },
    policy: {
      os: "win",
      title: "Running scripts is disabled",
      error: { win: ".\\.venv\\Scripts\\Activate.ps1 : File C:\\Users\\you\\handson-seminar\\.venv\\Scripts\\Activate.ps1 cannot be loaded because running scripts is disabled on this system." },
      fix: { win: "Allow scripts for your user once, then activate again." },
      cmd: { win: "Set-ExecutionPolicy -Scope CurrentUser RemoteSigned" },
    },
    version: {
      title: "No matching distribution found",
      error: { win: "ERROR: Could not find a version that satisfies the requirement fastapi==0.165.0\nERROR: No matching distribution found for fastapi==0.165.0" },
      fix: { win: "This project needs Python 3.11 or newer. Check your version." },
      cmd: { win: "python --version", mac: "python3 --version" },
    },
    module: {
      title: "No module named joblib",
      error: { win: "ModuleNotFoundError: No module named 'joblib'" },
      fix: { win: "The environment is off, or the packages are not installed. Activate it and install again." },
      cmd: { win: ".\\.venv\\Scripts\\Activate.ps1", mac: "source .venv/bin/activate" },
    },
    port: {
      title: "Port 8000 is in use",
      error: {
        win: "ERROR:    [Errno 10048] error while attempting to bind on address ('127.0.0.1', 8000): only one usage of each socket address (protocol/network address/port) is normally permitted",
        mac: "ERROR:    [Errno 48] error while attempting to bind on address ('127.0.0.1', 8000): address already in use",
      },
      fix: { win: "Another program uses that port. Start on another port, then use that port in the browser." },
      cmd: { win: "uvicorn app.main:app --reload --port 8010" },
    },
    notfound: {
      title: "uvicorn is not recognized",
      error: { win: "uvicorn : The term 'uvicorn' is not recognized as the name of a cmdlet, function, script file, or operable program.", mac: "zsh: command not found: uvicorn" },
      fix: { win: "Each new terminal starts with the environment off. Activate it in this terminal first." },
      cmd: { win: ".\\.venv\\Scripts\\Activate.ps1", mac: "source .venv/bin/activate" },
    },
    refused: {
      title: "This site can't be reached",
      error: { win: "127.0.0.1 refused to connect.\nERR_CONNECTION_REFUSED" },
      fix: { win: "The server is not running. Start uvicorn again and keep that terminal open." },
    },
    node: {
      title: "node is not recognized",
      error: { win: "node : The term 'node' is not recognized as the name of a cmdlet, function, script file, or operable program.", mac: "zsh: command not found: node" },
      fix: { win: "Install Node.js LTS from nodejs.org, then open a new terminal." },
    },
    gateway: {
      title: "Could not get a prediction",
      error: { win: '{\n  "message": "Could not get a prediction",\n  "detail": "fetch failed"\n}' },
      fix: { win: "The backend is up, but the model API is not. Start uvicorn in another terminal." },
    },
  };
})();
