# EV Charging Station Scheduling and Grid Loading Optimization

A responsive, multi-page Virtual Labs (vlabs.ac.in style) experiment website built with plain HTML, CSS, and vanilla JavaScript. Students and researchers can explore how smart EV charging scheduling (Earliest Deadline First with cost-aware valley filling) reduces transformer overloading, peak grid demand, Peak-to-Average Ratio (PAR), and electricity cost compared to uncoordinated charging.

## Features

- **Virtual Labs White Theme Layout**: Clean single-accent minimal UI with 8 experiment tabs (`Aim`, `Theory`, `Pretest`, `Procedure`, `Simulation`, `Posttest`, `References`, `Feedback`), responsive mobile slide-in drawer, and shared header/footer.
- **Zero External Dependencies**: No frameworks, no build tools, and no external CDNs. Custom responsive HTML5 Canvas animation and line chart with `ResizeObserver` and `devicePixelRatio` scaling.
- **Interactive 24-Hour Simulation & Virtual Instrument Panel**:
  - 96 fifteen-minute slots (`00:00` to `24:00`) with interpolated residential base load and time scrubber.
  - Physical-style controls: Main Grid Breaker switch, draggable rotary knobs (Grid Limit & Charger Power), tactile START / STOP buttons, WebAudio sound toggle, and 5-step guided tour.
  - 11 live instruments: Transformer Load analog dial with max-hold peak pointer, 7-segment LCD Wattmeter, rolling-digit Energy Odometer, 3-phase Voltmeter & Charger Ammeter, Frequency/PF display, Tariff Clock, Cost Counter, Thermal & Transformer Life Gauge, Status LEDs, and 2-hour Oscilloscope strip chart.
  - Hands-on scene interactions: clickable chargers (enable/disable, per-charger power cap), clickable EVs (VIP priority, force leave), drag-and-drop waiting EVs to free chargers, dynamic Add/Remove/Burst EVs, Scenario Events (Heat Wave, Power Cut, Solar Boost, Limit -20%), What-If Peak Predictor, and draggable Smart Scheduler Gantt Timeline.
  - Lab Notebook & Results: record up to 20 experimental snapshots, export CSV, and view auto-generated conclusions and charts.
- **Interactive Quizzes & Feedback**: Self-grading 10-question Pretest and 10-question Posttest with instant explanations and retry, plus client-side validated feedback form.

## Folder Structure

```text
ev-charging-vlab/
├── index.html
├── theory.html
├── pretest.html
├── procedure.html
├── simulation.html
├── posttest.html
├── references.html
├── feedback.html
├── README.md
├── .nojekyll
├── .github/
│   └── workflows/
│       └── pages.yml
└── assets/
    ├── css/
    │   └── style.css
    ├── images/
    │   └── logo.svg
    └── js/
        ├── main.js
        ├── quiz.js
        └── simulation.js
```

## How to Run Locally

1. **Direct File Open**: Open `ev-charging-vlab/index.html` directly in any modern web browser.
2. **VS Code Live Server**:
   - Open the `ev-charging-vlab` folder in VS Code.
   - Install/enable the **Live Server** extension.
   - Right-click `index.html` and select **Open with Live Server**.
3. **Python HTTP Server (Optional)**:
   ```bash
   cd ev-charging-vlab
   python -m http.server 8000
   ```
   Then visit `http://localhost:8000` in your browser.

## GitHub Pages Deployment Steps

1. Initialize Git and commit the project inside `ev-charging-vlab/`:
   ```bash
   cd ev-charging-vlab
   git init
   git add .
   git commit -m "Initial commit: EV Charging Virtual Lab"
   ```
2. Create a new repository on GitHub (e.g. `ev-charging-vlab`) and push:
   ```bash
   git branch -M main
   git remote add origin https://github.com/<your-username>/ev-charging-vlab.git
   git push -u origin main
   ```
3. Enable GitHub Pages:
   - Go to your GitHub repository **Settings > Pages**.
   - Under **Build and deployment**, select **Deploy from a branch**.
   - Choose branch **`main`** and folder **`/ (root)`**, then click **Save**.
   - (Alternatively, select **GitHub Actions** to use the included `.github/workflows/pages.yml` workflow.)
