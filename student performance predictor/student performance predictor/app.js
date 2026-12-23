const CSV_PATH = "./student_performance_120_students.csv";
const REQUIRED_COLUMNS = [
  "Student_ID",
  "Student_Name",
  "Study_Hours",
  "Phone_Usage",
  "Sleep_Hours",
  "Student_Marks",
  "Attendance",
  "Performance",
];
const CATEGORY_ORDER = ["Excellent", "Good", "Average", "Poor"];
const CATEGORY_COLORS = {
  Excellent: "#586e4c",
  Good: "#C99E2E",
  Average: "#E0B323",
  Poor: "#17365D",
};

let records = [];
let charts = [];
let toastTimer;
let selectedProfile = null;
let selectedPredictionRecord = null;
let activeChartData = [];

const $ = (selector) => document.querySelector(selector);

function setText(selector, text) {
  const element = $(selector);
  if (element) element.textContent = text;
}

function numericValue(value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function average(values) {
  const valid = values.filter((value) => Number.isFinite(value));
  if (!valid.length) return null;
  return valid.reduce((total, value) => total + value, 0) / valid.length;
}

function formatNumber(value, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatValue(value, digits = 1) {
  return Number.isFinite(value) ? formatNumber(value, digits) : "—";
}

function categoryFromMarks(marks) {
  if (!Number.isFinite(marks)) return "Unclassified";
  if (marks >= 85 && marks <= 100) return "Excellent";
  if (marks >= 70 && marks <= 84) return "Good";
  if (marks >= 50 && marks <= 69) return "Average";
  if (marks < 50) return "Poor";
  return "Unclassified";
}

function normalizeRows(rows) {
  return rows.map((row) => ({
    studentId: String(row.Student_ID ?? "").trim(),
    name: String(row.Student_Name ?? "").trim(),
    studyHours: numericValue(row.Study_Hours),
    phoneUsage: numericValue(row.Phone_Usage),
    sleepHours: numericValue(row.Sleep_Hours),
    marks: numericValue(row.Student_Marks),
    attendance: numericValue(row.Attendance),
    performance: String(row.Performance ?? "").trim(),
  }));
}

function parseCsv(source, isFile = false) {
  const read = isFile ? Promise.resolve().then(() => source.text()) : fetch(source).then((response) => {
    if (!response.ok) throw new Error(`Could not load dataset (${response.status}).`);
    return response.text();
  });
  return read.then((text) => {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    const input = text.replace(/^\uFEFF/, "");
    for (let index = 0; index < input.length; index += 1) {
      const character = input[index];
      if (quoted) {
        if (character === '"' && input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (character === '"') quoted = false;
        else field += character;
      } else if (character === '"') quoted = true;
      else if (character === ",") {
        row.push(field);
        field = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && input[index + 1] === "\n") index += 1;
        row.push(field);
        if (row.some((value) => value.trim() !== "")) rows.push(row);
        row = [];
        field = "";
      } else field += character;
    }
    row.push(field);
    if (row.some((value) => value.trim() !== "")) rows.push(row);
    if (quoted) throw new Error("The CSV ends inside a quoted field.");
    if (!rows.length) throw new Error("The CSV contains no header row.");
    const fields = rows.shift().map((value) => value.trim());
    const missing = REQUIRED_COLUMNS.filter((column) => !fields.includes(column));
    if (missing.length) throw new Error(`CSV is missing required columns: ${missing.join(", ")}`);
    const data = rows.map((values, rowIndex) => {
      if (values.length !== fields.length) {
        throw new Error(`CSV row ${rowIndex + 2} has ${values.length} values; expected ${fields.length}.`);
      }
      return Object.fromEntries(fields.map((name, index) => [name, values[index]]));
    });
    return { rows: data, fields };
  });
}

function setDatasetStatus(message, isError = false) {
  const status = $(".source-status");
  if (status) {
    status.classList.toggle("error", isError);
    setText("#datasetStatus", message);
  }
  setText("#aboutLoadStatus", message);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 4200);
}

function showLoadError(error) {
  const message = error instanceof Error ? error.message : String(error);
  setDatasetStatus("Dataset could not be loaded", true);
  setText("#sidebarStudentCount", "Dataset unavailable");
  setText("#aboutDatasetSummary", message);
  setText("#tableSummary", "No records loaded.");
  $("#studentTableBody").replaceChildren(
    makeMessageRow(
      "Could not load the CSV. Use Import CSV to choose the dataset, or start a local server as described below."
    )
  );
  showToast(
    `${message} Start the dashboard with python .\\dashboard_server.py from the project folder, then open http://127.0.0.1:8000.`
  );
}

function makeMessageRow(message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "table-message";
  cell.colSpan = 8;
  cell.textContent = message;
  row.append(cell);
  return row;
}

function setOverviewStats(data) {
  setText("#totalStudents", data.length.toLocaleString());
  setText("#averageMarks", formatValue(average(data.map((row) => row.marks))));
  setText(
    "#averageAttendance",
    `${formatValue(average(data.map((row) => row.attendance)))}%`
  );
  setText(
    "#averageStudy",
    `${formatValue(average(data.map((row) => row.studyHours)))}h`
  );
  setText(
    "#averagePhone",
    `${formatValue(average(data.map((row) => row.phoneUsage)))}h`
  );
  setText(
    "#averageSleep",
    `${formatValue(average(data.map((row) => row.sleepHours)))}h`
  );
  setText("#marksContext", "class average");
  setText("#sidebarStudentCount", `${data.length.toLocaleString()} records loaded`);
  setText("#recordCount", `${data.length.toLocaleString()} students`);
  setText(
    "#aboutDatasetSummary",
    `${data.length.toLocaleString()} student records · ${REQUIRED_COLUMNS.length} columns · Loaded directly from CSV.`
  );
  setText("#tableSummary", `Showing all ${data.length.toLocaleString()} records.`);
}

function performanceClass(label) {
  const normalized = String(label).toLowerCase();
  return ["excellent", "good", "average", "poor"].includes(normalized)
    ? normalized
    : "average";
}

function renderPerformanceFilter(data) {
  const select = $("#performanceFilter");
  const currentValue = select.value;
  const categories = [...new Set(data.map((row) => row.performance).filter(Boolean))];
  categories.sort((left, right) => {
    const leftIndex = CATEGORY_ORDER.indexOf(left);
    const rightIndex = CATEGORY_ORDER.indexOf(right);
    if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });
  select.replaceChildren(new Option("All performance", ""));
  categories.forEach((category) => select.add(new Option(category, category)));
  if (categories.includes(currentValue)) select.value = currentValue;
}

function sortValue(row, key) {
  if (key === "marks") return row.marks;
  if (key === "attendance") return row.attendance;
  return row.studyHours;
}

function filteredRecords() {
  const query = $("#searchInput").value.trim().toLocaleLowerCase();
  const category = $("#performanceFilter").value;
  const [sortKey, direction] = $("#sortSelect").value.split("-");
  const multiplier = direction === "asc" ? 1 : -1;
  return records
    .filter((row) => {
      const matchesSearch =
        !query ||
        row.studentId.toLocaleLowerCase().includes(query) ||
        row.name.toLocaleLowerCase().includes(query);
      return matchesSearch && (!category || row.performance === category);
    })
    .sort((left, right) => {
      const leftValue = sortValue(left, sortKey);
      const rightValue = sortValue(right, sortKey);
      if (!Number.isFinite(leftValue)) return Number.isFinite(rightValue) ? 1 : 0;
      if (!Number.isFinite(rightValue)) return -1;
      return (leftValue - rightValue) * multiplier;
    });
}

function addCell(row, value, className = "") {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  cell.textContent = value;
  row.append(cell);
  return cell;
}

function renderTable() {
  const visibleRecords = filteredRecords();
  const body = $("#studentTableBody");
  const fragment = document.createDocumentFragment();
  if (!visibleRecords.length) {
    body.replaceChildren(makeMessageRow("No students match the current search or filter."));
  } else {
    visibleRecords.forEach((student) => {
      const row = document.createElement("tr");
      addCell(row, student.studentId || "—", "student-id-cell");
      addCell(row, student.name || "—", "student-name-cell");
      addCell(row, formatValue(student.studyHours), "numeric-cell");
      addCell(row, formatValue(student.phoneUsage), "numeric-cell");
      addCell(row, formatValue(student.sleepHours), "numeric-cell");
      addCell(row, formatValue(student.marks, 0), "numeric-cell");
      addCell(row, Number.isFinite(student.attendance) ? `${formatNumber(student.attendance, 0)}%` : "—", "numeric-cell");
      const performanceCell = addCell(row, "");
      const badge = document.createElement("span");
      badge.className = `performance-badge ${performanceClass(student.performance)}`;
      badge.textContent = student.performance || "Not recorded";
      performanceCell.append(badge);
      fragment.append(row);
    });
    body.replaceChildren(fragment);
  }

  setText(
    "#tableSummary",
    visibleRecords.length === records.length
      ? `Showing all ${records.length.toLocaleString()} records.`
      : `Showing ${visibleRecords.length.toLocaleString()} of ${records.length.toLocaleString()} records.`
  );
  setText("#recordCount", `${visibleRecords.length.toLocaleString()} shown`);
}

function renderStudentOptions(data) {
  const options = document.createDocumentFragment();
  data.forEach((student) => {
    const option = document.createElement("option");
    option.value = `${student.studentId} · ${student.name}`;
    options.append(option);
  });
  $("#studentOptions").replaceChildren(options);
}

function findStudentFromSearch(value) {
  const query = value.trim().toLocaleLowerCase();
  if (!query) return { student: null, ambiguous: false };
  const exactId = records.find(
    (student) => student.studentId.toLocaleLowerCase() === query
  );
  if (exactId) return { student: exactId, ambiguous: false };
  const exactOption = records.find(
    (student) => `${student.studentId} · ${student.name}`.toLocaleLowerCase() === query
  );
  if (exactOption) return { student: exactOption, ambiguous: false };
  const exactNames = records.filter(
    (student) => student.name.toLocaleLowerCase() === query
  );
  if (exactNames.length === 1) return { student: exactNames[0], ambiguous: false };
  return { student: null, ambiguous: exactNames.length > 1 };
}

function renderTopperFilter(data) {
  const select = $("#topperFilter");
  const currentValue = select.value;
  const categories = [...new Set(data.map((student) => student.performance).filter(Boolean))];
  categories.sort((left, right) => {
    const leftIndex = CATEGORY_ORDER.indexOf(left);
    const rightIndex = CATEGORY_ORDER.indexOf(right);
    if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });
  select.replaceChildren(new Option("All categories", ""));
  categories.forEach((category) => select.add(new Option(category, category)));
  if (categories.includes(currentValue)) select.value = currentValue;
}

function renderToppers() {
  const category = $("#topperFilter").value;
  const topTen = records
    .filter((student) => Number.isFinite(student.marks))
    .filter((student) => !category || student.performance === category)
    .slice()
    .sort((left, right) => right.marks - left.marks)
    .slice(0, 10);
  const visible = topTen.map((student, index) => ({ student, rank: index + 1 }));
  const body = $("#toppersList");
  if (!visible.length) {
    body.replaceChildren(makeMessageRow("No students match this performance category."));
    setText("#topperCount", "0 students");
    return;
  }

  const fragment = document.createDocumentFragment();
  visible.forEach(({ student, rank }) => {
    const row = document.createElement("tr");
    addCell(row, String(rank).padStart(2, "0"), "rank-number");

    const nameCell = addCell(row, "");
    nameCell.className = "topper-name";
    nameCell.textContent = student.name || "Unnamed student";
    const nameNote = document.createElement("small");
    nameNote.textContent =
      Number.isFinite(student.marks) && student.marks >= 85
        ? "Topper · Excellent marks"
        : "Top 10 by marks";
    nameCell.append(nameNote);

    addCell(row, student.studentId || "—", "student-id-cell");
    addCell(row, formatValue(student.marks, 0), "numeric-cell topper-marks");

    const performanceCell = addCell(row, "");
    const badge = document.createElement("span");
    badge.className = `performance-badge ${performanceClass(student.performance)}`;
    badge.textContent = student.performance || "Not recorded";
    performanceCell.append(badge);
    addCell(
      row,
      Number.isFinite(student.attendance)
        ? `${formatNumber(student.attendance, 0)}%`
        : "—",
      "numeric-cell"
    );

    const actionCell = addCell(row, "");
    const button = document.createElement("button");
    button.className = "topper-action";
    button.type = "button";
    button.dataset.studentId = student.studentId;
    button.textContent = "View details";
    actionCell.append(button);
    fragment.append(row);
  });
  body.replaceChildren(fragment);
  setText("#topperCount", `${visible.length} ${category || "top"} ${visible.length === 1 ? "student" : "students"}`);
}

function profileMetric(label, value) {
  const item = document.createElement("div");
  item.className = "profile-metric";
  const caption = document.createElement("span");
  caption.textContent = label;
  const metric = document.createElement("strong");
  metric.textContent = value;
  item.append(caption, metric);
  return item;
}

function showStudentProfile(student) {
  selectedProfile = student;
  $("#studentLookupInput").value = `${student.studentId} · ${student.name}`;
  $("#studentProfile").hidden = false;
  setText("#profileName", student.name || "Unnamed student");
  setText("#profileId", student.studentId || "No student ID");
  setText(
    "#profileInitials",
    (student.name || student.studentId || "?")
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("")
  );
  const performanceBadge = $("#profilePerformance");
  performanceBadge.className = `performance-badge ${performanceClass(student.performance)}`;
  performanceBadge.textContent = student.performance || "Not recorded";

  const metrics = [
    ["Study hours", `${formatValue(student.studyHours)} h`],
    ["Phone usage", `${formatValue(student.phoneUsage)} h`],
    ["Sleep hours", `${formatValue(student.sleepHours)} h`],
    ["Student marks", formatValue(student.marks, 0)],
    ["Attendance", Number.isFinite(student.attendance) ? `${formatNumber(student.attendance, 0)}%` : "—"],
    ["CSV performance", student.performance || "Not recorded"],
  ];
  const fragment = document.createDocumentFragment();
  metrics.forEach(([label, value]) => fragment.append(profileMetric(label, value)));
  $("#profileMetrics").replaceChildren(fragment);
  setText("#studentLookupHint", "Student record selected. Use the button below to prefill the prediction form.");
}

function populatePrediction(student) {
  const form = $("#predictionForm");
  form.elements.Study_Hours.value = student.studyHours ?? "";
  form.elements.Phone_Usage.value = student.phoneUsage ?? "";
  form.elements.Sleep_Hours.value = student.sleepHours ?? "";
  form.elements.Attendance.value = student.attendance ?? "";
  selectedPredictionRecord = student;
  $("#predictionStudentSearch").value = `${student.studentId} · ${student.name}`;
}

function showPredictionError(message) {
  $("#predictionPlaceholder").hidden = true;
  $("#predictionOutput").hidden = true;
  const error = $("#predictionError");
  error.textContent = message;
  error.hidden = false;
}

function setupPrediction() {
  fetch("/api/model-info")
    .then((response) => {
      if (!response.ok) throw new Error("Prediction service is not available.");
      return response.json();
    })
    .then((info) => {
      setText(
        "#modelDescription",
        `${info.model_name} · validation MAE ${formatNumber(info.test_mae, 2)} marks on ${info.testing_rows} held-out students. Model trained from ${info.training_csv}.`
      );
    })
    .catch(() => {
      setText(
        "#modelDescription",
        "Start dashboard_server.py from the project folder to enable saved-model predictions."
      );
    });

  $("#predictionStudentSearch").addEventListener("input", (event) => {
    const { student } = findStudentFromSearch(event.target.value);
    if (!student) {
      selectedPredictionRecord = null;
      return;
    }
    populatePrediction(student);
    showToast(`Loaded ${student.name || student.studentId} into the prediction form.`);
  });

  $("#predictionForm").addEventListener("input", () => {
    if (!selectedPredictionRecord) return;
    const form = $("#predictionForm");
    const matchesSelectedStudent =
      Number(form.elements.Study_Hours.value) === selectedPredictionRecord.studyHours &&
      Number(form.elements.Phone_Usage.value) === selectedPredictionRecord.phoneUsage &&
      Number(form.elements.Sleep_Hours.value) === selectedPredictionRecord.sleepHours &&
      Number(form.elements.Attendance.value) === selectedPredictionRecord.attendance;
    if (!matchesSelectedStudent) selectedPredictionRecord = null;
  });

  $("#predictionForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const button = $("#predictButton");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    $("#predictionError").hidden = true;
    const payload = {
      Study_Hours: Number(form.elements.Study_Hours.value),
      Phone_Usage: Number(form.elements.Phone_Usage.value),
      Sleep_Hours: Number(form.elements.Sleep_Hours.value),
      Attendance: Number(form.elements.Attendance.value),
    };

    try {
      const response = await fetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Prediction request failed.");

      $("#predictionPlaceholder").hidden = true;
      $("#predictionError").hidden = true;
      $("#predictionOutput").hidden = false;
      setText(
        "#predictionStudentName",
        selectedPredictionRecord
          ? `${selectedPredictionRecord.name || selectedPredictionRecord.studentId}`
          : "New student estimate"
      );
      setText("#predictedMarks", formatNumber(result.predicted_marks, 1));
      const categoryBadge = $("#predictedCategory");
      categoryBadge.className = `performance-badge ${performanceClass(result.performance)}`;
      categoryBadge.textContent = result.performance;
      const comparison = $("#actualMarksComparison");
      if (selectedPredictionRecord && Number.isFinite(selectedPredictionRecord.marks)) {
        comparison.hidden = false;
        comparison.textContent = `CSV marks: ${formatNumber(selectedPredictionRecord.marks, 0)} · Model estimate: ${formatNumber(result.predicted_marks, 1)}`;
      } else {
        comparison.hidden = true;
      }
      setText(
        "#predictionDisclaimer",
        `Estimated by ${result.model_name}. Validation MAE: ${formatNumber(result.test_mae, 2)} marks on held-out data. Category is assigned from estimated marks; this is not a guaranteed result.`
      );
    } catch (error) {
      showPredictionError(
        `${error.message} Confirm dashboard_server.py is running in the project folder.`
      );
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  });

  $("#profilePredictButton").addEventListener("click", () => {
    if (!selectedProfile) return;
    populatePrediction(selectedProfile);
    activatePage("predictor");
    $("#predictionStudentSearch").focus({ preventScroll: true });
  });
}

function pearsonCorrelation(data, xKey, yKey) {
  const pairs = data.filter(
    (row) => Number.isFinite(row[xKey]) && Number.isFinite(row[yKey])
  );
  if (pairs.length < 2) return null;
  const meanX = average(pairs.map((row) => row[xKey]));
  const meanY = average(pairs.map((row) => row[yKey]));
  const numerator = pairs.reduce(
    (sum, row) => sum + (row[xKey] - meanX) * (row[yKey] - meanY),
    0
  );
  const denominator = Math.sqrt(
    pairs.reduce((sum, row) => sum + (row[xKey] - meanX) ** 2, 0) *
      pairs.reduce((sum, row) => sum + (row[yKey] - meanY) ** 2, 0)
  );
  return denominator ? numerator / denominator : null;
}

function correlationDescription(correlation) {
  if (!Number.isFinite(correlation)) return "not available";
  const magnitude = Math.abs(correlation);
  let strength = "very weak";
  if (magnitude >= 0.6) strength = "strong";
  else if (magnitude >= 0.3) strength = "moderate";
  else if (magnitude >= 0.1) strength = "weak";
  const direction = correlation >= 0 ? "positive" : "negative";
  return `${strength} ${direction} association (r = ${formatNumber(correlation, 2)})`;
}

function chartColorFor(row) {
  return CATEGORY_COLORS[categoryFromMarks(row.marks)] || "#90A0B4";
}

function commonChartOptions(xTitle, yTitle) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 450 },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: "#172A45",
        titleColor: "#F8FAFD",
        bodyColor: "#EAF0F7",
        padding: 10,
        displayColors: false,
        callbacks: {
          title: (items) => {
            const point = items[0]?.raw;
            return point?.studentName
              ? `${point.studentName} · ${point.studentId}`
              : "";
          },
          label: (context) =>
            `${xTitle}: ${formatNumber(context.parsed.x, 1)} · ${yTitle}: ${formatNumber(context.parsed.y, 0)}`,
        },
      },
    },
    scales: {
      x: {
        title: {
          display: true,
          text: xTitle,
          color: "#66778A",
          font: { family: "DM Sans", size: 11, weight: "600" },
        },
        ticks: { color: "#66778A", font: { family: "DM Sans", size: 10 } },
        grid: { color: "rgba(213, 223, 235, 0.55)" },
        border: { display: false },
      },
      y: {
        title: {
          display: true,
          text: yTitle,
          color: "#66778A",
          font: { family: "DM Sans", size: 11, weight: "600" },
        },
        ticks: { color: "#66778A", font: { family: "DM Sans", size: 10 } },
        grid: { color: "rgba(213, 223, 235, 0.55)" },
        border: { display: false },
        min: 0,
        max: 100,
      },
    },
  };
}

function createScatterChart(canvasId, xKey, xTitle, data) {
  const points = data
    .filter((row) => Number.isFinite(row[xKey]) && Number.isFinite(row.marks))
    .map((row) => ({
      x: row[xKey],
      y: row.marks,
      studentName: row.name,
      studentId: row.studentId,
      pointColor: chartColorFor(row),
    }));
  const chart = new window.Chart($(`#${canvasId}`), {
    type: "scatter",
    data: {
      datasets: [
        {
          label: "Students",
          data: points,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: points.map((point) => point.pointColor),
          pointBorderColor: "#F8FAFD",
          pointBorderWidth: 1,
        },
      ],
    },
    options: commonChartOptions(xTitle, "Marks"),
  });
  charts.push(chart);
}

function drawFallbackCharts(data) {
  if (!data.length || !$("#analysis").classList.contains("page-visible")) return;
  const drawCanvas = (id, painter) => {
    const canvas = $(`#${id}`);
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    painter(context, rect.width, rect.height);
  };
  const counts = CATEGORY_ORDER.map((category) => data.filter((row) => categoryFromMarks(row.marks) === category).length);
  drawCanvas("distributionChart", (ctx, width, height) => {
    const total = counts.reduce((sum, count) => sum + count, 0) || 1;
    const centerX = width / 2;
    const centerY = height * 0.43;
    const radius = Math.min(width * 0.3, height * 0.34);
    let angle = -Math.PI / 2;
    counts.forEach((count, index) => {
      const next = angle + (count / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, angle, next);
      ctx.strokeStyle = CATEGORY_COLORS[CATEGORY_ORDER[index]];
      ctx.lineWidth = Math.max(18, radius * 0.3);
      ctx.stroke();
      angle = next;
    });
    ctx.textAlign = "center";
    ctx.fillStyle = "#172A45";
    ctx.font = "600 22px DM Sans, sans-serif";
    ctx.fillText(String(total), centerX, centerY + 5);
    ctx.fillStyle = "#66778A";
    ctx.font = "12px DM Sans, sans-serif";
    ctx.fillText("students", centerX, centerY + 24);
    ctx.textAlign = "left";
    const legendY = height - 40;
    const itemWidth = width / 2;
    CATEGORY_ORDER.forEach((category, index) => {
      const x = (index % 2) * itemWidth + 10;
      const y = legendY + Math.floor(index / 2) * 20;
      ctx.fillStyle = CATEGORY_COLORS[category];
      ctx.fillRect(x, y - 8, 8, 8);
      ctx.fillStyle = "#42546D";
      ctx.font = "11px DM Sans, sans-serif";
      ctx.fillText(`${category} (${counts[index]})`, x + 13, y);
    });
  });
  const scatterConfigs = [
    ["studyChart", "studyHours", "Study hours / day"],
    ["phoneChart", "phoneUsage", "Phone hours / day"],
    ["sleepChart", "sleepHours", "Sleep hours / day"],
    ["attendanceChart", "attendance", "Attendance (%)"],
  ];
  scatterConfigs.forEach(([id, key, title]) => drawCanvas(id, (ctx, width, height) => {
    const points = data.filter((row) => Number.isFinite(row[key]) && Number.isFinite(row.marks));
    const left = 42, right = 10, top = 12, bottom = 32;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    const maxX = Math.max(1, ...points.map((row) => row[key]));
    ctx.font = "10px DM Sans, sans-serif";
    ctx.strokeStyle = "#D5DFEB";
    ctx.fillStyle = "#66778A";
    ctx.lineWidth = 1;
    for (let tick = 0; tick <= 4; tick += 1) {
      const y = top + (plotHeight * tick) / 4;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillText(String(100 - tick * 25), left - 7, y + 3);
    }
    points.forEach((row) => {
      const x = left + (row[key] / maxX) * plotWidth;
      const y = top + (1 - row.marks / 100) * plotHeight;
      ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = chartColorFor(row); ctx.fill();
      ctx.strokeStyle = "#F8FAFD"; ctx.stroke();
    });
    ctx.textAlign = "center";
    ctx.fillStyle = "#66778A";
    ctx.fillText(title, left + plotWidth / 2, height - 5);
  }));
}

function createCharts(data) {
  activeChartData = data;
  if (!window.Chart) {
    drawFallbackCharts(data);
    return;
  }
  charts.forEach((chart) => chart.destroy());
  charts = [];

  const counts = CATEGORY_ORDER.map(
    (category) =>
      data.filter((row) => categoryFromMarks(row.marks) === category).length
  );
  charts.push(
    new window.Chart($("#distributionChart"), {
      type: "doughnut",
      data: {
        labels: CATEGORY_ORDER,
        datasets: [
          {
            data: counts,
            backgroundColor: CATEGORY_ORDER.map((category) => CATEGORY_COLORS[category]),
            borderColor: "#F8FAFD",
            borderWidth: 4,
            hoverOffset: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "68%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              usePointStyle: true,
              pointStyle: "circle",
              boxWidth: 7,
              boxHeight: 7,
              padding: 15,
              color: "#42546D",
              font: { family: "DM Sans", size: 11 },
            },
          },
          tooltip: {
            backgroundColor: "#172A45",
            titleColor: "#F8FAFD",
            bodyColor: "#EAF0F7",
            callbacks: {
              label: (context) =>
                ` ${context.label}: ${context.parsed} students (${formatNumber((context.parsed / data.length) * 100, 1)}%)`,
            },
          },
        },
      },
    })
  );
  createScatterChart("studyChart", "studyHours", "Study hours / day", data);
  createScatterChart("phoneChart", "phoneUsage", "Phone hours / day", data);
  createScatterChart("sleepChart", "sleepHours", "Sleep hours / day", data);
  createScatterChart("attendanceChart", "attendance", "Attendance (%)", data);
}

function createStudentList(container, students, emptyText, valueLabel = "marks") {
  const element = $(container);
  if (!students.length) {
    element.textContent = emptyText;
    element.className = "insight-paragraph";
    return;
  }
  element.className = "student-list";
  const fragment = document.createDocumentFragment();
  students.forEach((student) => {
    const item = document.createElement("div");
    item.className = "student-list-item";
    const name = document.createElement("strong");
    name.textContent = `${student.name || student.studentId || "Unnamed student"} · ${student.studentId || "No ID"}`;
    const value = document.createElement("span");
    value.textContent = `${formatValue(student.marks, 0)} ${valueLabel}`;
    item.append(name, value);
    fragment.append(item);
  });
  element.replaceChildren(fragment);
}

function setInsights(data) {
  const validMarks = data.filter((row) => Number.isFinite(row.marks));
  const highPerformers = validMarks
    .filter((row) => row.marks >= 85)
    .sort((left, right) => right.marks - left.marks)
    .slice(0, 4);
  const studentsNeedingSupport = validMarks
    .filter((row) => row.marks < 50)
    .sort((left, right) => left.marks - right.marks)
    .slice(0, 4);
  createStudentList(
    "#highPerformers",
    highPerformers,
    "No students reached the 85-mark Excellent threshold."
  );
  createStudentList(
    "#improvementStudents",
    studentsNeedingSupport,
    "No students are below the 50-mark support threshold."
  );

  const studyCorrelation = pearsonCorrelation(data, "studyHours", "marks");
  setText("#studyCorrelation", Number.isFinite(studyCorrelation) ? `r ${formatNumber(studyCorrelation, 2)}` : "r —");
  setText(
    "#studyInsight",
    `Across ${data.filter((row) => Number.isFinite(row.studyHours) && Number.isFinite(row.marks)).length} complete records, study hours and marks show a ${correlationDescription(studyCorrelation)}. This describes association, not proof of cause.`
  );

  const phoneValues = data
    .map((row) => row.phoneUsage)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const upperQuartile = phoneValues.length
    ? phoneValues[Math.floor((phoneValues.length - 1) * 0.75)]
    : null;
  const highPhoneUsers = data
    .filter(
      (row) =>
        Number.isFinite(row.phoneUsage) &&
        Number.isFinite(upperQuartile) &&
        row.phoneUsage >= upperQuartile
    )
    .sort((left, right) => right.phoneUsage - left.phoneUsage)
    .slice(0, 4);
  if (highPhoneUsers.length) {
    const phoneList = $("#phoneInsight");
    phoneList.className = "insight-content";
    const summary = document.createElement("p");
    summary.className = "insight-paragraph";
    summary.textContent = `Upper-quartile usage starts at ${formatNumber(upperQuartile)} hours per day. Highest users:`;
    const list = document.createElement("div");
    list.className = "student-list";
    highPhoneUsers.forEach((student) => {
      const item = document.createElement("div");
      item.className = "student-list-item";
      const name = document.createElement("strong");
      name.textContent = `${student.name || student.studentId} · ${student.studentId}`;
      const usage = document.createElement("span");
      usage.textContent = `${formatNumber(student.phoneUsage)}h`;
      item.append(name, usage);
      list.append(item);
    });
    phoneList.replaceChildren(summary, list);
  } else {
    setText("#phoneInsight", "Phone usage values are not available in the loaded records.");
  }

  const lowAttendance = data.filter(
    (row) => Number.isFinite(row.attendance) && row.attendance < 75
  );
  const higherAttendance = data.filter(
    (row) => Number.isFinite(row.attendance) && row.attendance >= 75
  );
  const lowAttendanceMarks = average(lowAttendance.map((row) => row.marks));
  const higherAttendanceMarks = average(higherAttendance.map((row) => row.marks));
  setText(
    "#attendanceInsight",
    `${lowAttendance.length} students have attendance below 75%. Their average marks are ${formatValue(lowAttendanceMarks, 1)}; students at or above 75% average ${formatValue(higherAttendanceMarks, 1)} marks. These are descriptive group averages.`
  );

  const sleepGroups = [
    { label: "Under 6 hours", matches: (hours) => hours < 6 },
    { label: "6 to 8 hours", matches: (hours) => hours >= 6 && hours <= 8 },
    { label: "Over 8 hours", matches: (hours) => hours > 8 },
  ];
  const sleepElement = $("#sleepInsight");
  sleepElement.className = "sleep-groups";
  const sleepFragment = document.createDocumentFragment();
  sleepGroups.forEach((group) => {
    const groupRows = data.filter(
      (row) =>
        Number.isFinite(row.sleepHours) &&
        Number.isFinite(row.marks) &&
        group.matches(row.sleepHours)
    );
    const line = document.createElement("div");
    line.className = "sleep-group-row";
    const label = document.createElement("span");
    label.textContent = `${group.label} · ${groupRows.length} students`;
    const marks = document.createElement("strong");
    marks.textContent = `${formatValue(average(groupRows.map((row) => row.marks)), 1)} avg`;
    line.append(label, marks);
    sleepFragment.append(line);
  });
  sleepElement.replaceChildren(sleepFragment);
}

function updateDashboard(rows, fields, filename) {
  const missing = REQUIRED_COLUMNS.filter((column) => !fields.includes(column));
  if (missing.length) {
    throw new Error(`CSV is missing required columns: ${missing.join(", ")}`);
  }
  const cleanedRows = rows.filter((row) =>
    Object.values(row).some((value) => String(value ?? "").trim() !== "")
  );
  if (!cleanedRows.length) {
    throw new Error("The CSV contains no student records.");
  }
  selectedProfile = null;
  selectedPredictionRecord = null;
  $("#studentLookupInput").value = "";
  $("#studentProfile").hidden = true;
  setText("#studentLookupHint", "Type an ID or name and select a matching student.");
  $("#predictionStudentSearch").value = "";
  $("#predictionForm").reset();
  $("#predictionPlaceholder").hidden = false;
  $("#predictionOutput").hidden = true;
  $("#predictionError").hidden = true;
  records = normalizeRows(cleanedRows);
  renderPerformanceFilter(records);
  renderStudentOptions(records);
  renderTopperFilter(records);
  setOverviewStats(records);
  renderTable();
  renderToppers();
  setInsights(records);
  createCharts(records);
  const displayName = filename || "student_performance_120_students.csv";
  setText("#aboutFileName", displayName);
  setText(
    ".source-file span",
    displayName.length > 35 ? `${displayName.slice(0, 32)}...` : displayName
  );
  setDatasetStatus(`${records.length.toLocaleString()} student records loaded`);
  showToast(`Loaded ${records.length.toLocaleString()} student records from ${displayName}.`);
}

function loadDefaultCsv() {
  setDatasetStatus("Loading your dataset...");
  parseCsv(CSV_PATH)
    .then(({ rows, fields }) => updateDashboard(rows, fields, "student_performance_120_students.csv"))
    .catch(showLoadError);
}

function loadUploadedCsv(file) {
  if (!file) return;
  setDatasetStatus(`Reading ${file.name}...`);
  parseCsv(file, true)
    .then(({ rows, fields }) => updateDashboard(rows, fields, file.name))
    .catch(showLoadError);
}

function setupInteractions() {
  $("#searchInput").addEventListener("input", renderTable);
  $("#performanceFilter").addEventListener("change", renderTable);
  $("#sortSelect").addEventListener("change", renderTable);
  $("#topperFilter").addEventListener("change", renderToppers);
  $("#studentLookupInput").addEventListener("input", (event) => {
    const { student, ambiguous } = findStudentFromSearch(event.target.value);
    if (student) {
      showStudentProfile(student);
      return;
    }
    selectedProfile = null;
    $("#studentProfile").hidden = true;
    setText(
      "#studentLookupHint",
      ambiguous
        ? "Several students share that name. Search by their unique Student ID."
        : "Type an ID or name and select a matching student."
    );
  });
  $("#toppersList").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-student-id]");
    if (!button) return;
    const student = records.find((row) => row.studentId === button.dataset.studentId);
    if (!student) return;
    showStudentProfile(student);
    activatePage("student-lookup");
    $("#studentProfile").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $("#csvUpload").addEventListener("change", (event) => {
    loadUploadedCsv(event.target.files[0]);
    event.target.value = "";
  });

  const sidebar = $("#sidebar");
  const menuToggle = $("#menuToggle");
  menuToggle.addEventListener("click", () => {
    const isOpen = sidebar.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
  });

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      activatePage(link.hash.slice(1));
    });
  });

  setText(
    "#todayLabel",
    new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date())
  );
  setupPrediction();
}

function activatePage(pageId, updateHistory = true) {
  const screens = [...document.querySelectorAll(".page-screen")];
  if (!screens.some((screen) => screen.dataset.page === pageId)) return;

  screens.forEach((screen) => {
    screen.classList.toggle("page-visible", screen.dataset.page === pageId);
  });
  if (pageId === "analysis" && !window.Chart && activeChartData.length) {
    requestAnimationFrame(() => drawFallbackCharts(activeChartData));
  }
  document.querySelectorAll(".nav-link").forEach((link) => {
    const active = link.hash.slice(1) === pageId;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  const activeLink = [...document.querySelectorAll(".nav-link")].find(
    (link) => link.hash.slice(1) === pageId
  );
  setText("#currentSection", activeLink?.textContent.trim() || "Dashboard");
  $("#dashboard").scrollTop = 0;
  $("#sidebar").classList.remove("open");
  $("#menuToggle").setAttribute("aria-expanded", "false");
  $("#menuToggle").setAttribute("aria-label", "Open navigation");

  if (updateHistory && window.location.hash !== `#${pageId}`) {
    window.history.pushState({ pageId }, "", `#${pageId}`);
  }
}

window.addEventListener("popstate", () => {
  activatePage(window.location.hash.slice(1) || "dashboard", false);
});

activatePage(window.location.hash.slice(1) || "dashboard", false);
setupInteractions();
loadDefaultCsv();
