const API_URL = "https://elasticnes.saude.gov.br/leitos/_search";
const LOCAL_API_URL = "/api/leitos";
const MAX_RESULTS = 10000;

const form = document.querySelector("#city-form");
const input = document.querySelector("#city-input");
const button = document.querySelector("#search-button");
const statusEl = document.querySelector("#status");
const resultEl = document.querySelector("#result");
const chartPanel = document.querySelector("#chart-panel");
const chartEl = document.querySelector("#chart");
const chartNote = document.querySelector("#chart-note");
const matchesEl = document.querySelector("#matches");
const matchesList = document.querySelector("#matches-list");

const output = {
  city: document.querySelector("#result-city"),
  beds: document.querySelector("#result-beds"),
  sus: document.querySelector("#result-sus"),
  hospitals: document.querySelector("#result-hospitals"),
  period: document.querySelector("#result-period"),
};

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await searchCity(input.value.trim());
});

async function searchCity(cityName) {
  if (!cityName) return;

  setLoading(true);
  setStatus(`Buscando leitos para ${cityName}...`);
  resultEl.classList.add("hidden");
  chartPanel.classList.add("hidden");
  matchesEl.classList.add("hidden");

  try {
    const rows = await fetchBeds(cityName);
    const exactRows = filterByCity(rows, cityName);

    if (!exactRows.length) {
      setStatus(
        `Nenhum registro foi encontrado para "${cityName}". Tente usar acentos ou o nome oficial do município.`,
        true,
      );
      return;
    }

    const latestRows = keepLatestPeriod(exactRows);
    const totals = summarize(latestRows, exactRows);
    renderResult(totals);
    renderChart(buildPrivateBedsByYear(exactRows));
    renderMatches(rows, cityName);
    setStatus(`Consulta concluída com ${latestRows.length} registro(s) somado(s).`);
  } catch (error) {
    console.error(error);
    setStatus(
      "Não foi possível consultar a API do ElastiCNES. Se o navegador bloquear por CORS, execute este site por um servidor local ou use uma pequena API intermediária.",
      true,
    );
  } finally {
    setLoading(false);
  }
}

async function fetchBeds(cityName) {
  if (location.protocol !== "file:") {
    try {
      const localResponse = await fetch(`${LOCAL_API_URL}?cidade=${encodeURIComponent(cityName)}`);
      if (localResponse.ok) {
        const payload = await localResponse.json();
        return payload.rows ?? [];
      }
    } catch (error) {
      console.warn("API local indisponível, tentando consulta direta.", error);
    }
  }

  const query = {
    size: MAX_RESULTS,
    track_total_hits: true,
    query: {
      query_string: {
        query: escapeElasticQuery(cityName),
        default_operator: "AND",
      },
    },
  };

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(query),
  });

  if (!response.ok) {
    throw new Error(`API respondeu com HTTP ${response.status}`);
  }

  const data = await response.json();
  return (data.hits?.hits ?? []).map((hit) => hit._source ?? {});
}

function filterByCity(rows, cityName) {
  const expected = normalize(cityName);
  return rows.filter((row) => normalize(readField(row, CITY_FIELDS)) === expected);
}

function keepLatestPeriod(rows) {
  const periods = rows.map(readPeriod).filter(Boolean);
  if (!periods.length) return rows;

  const latest = periods.sort(comparePeriods).at(-1);
  return rows.filter((row) => readPeriod(row) === latest);
}

function summarize(rows, allRows) {
  const first = rows[0] ?? {};
  return {
    city: readField(first, CITY_FIELDS) || "Município encontrado",
    period: readPeriod(first) || "Não informada",
    beds: rows.reduce((total, row) => total + readNumber(row, EXISTING_BEDS_FIELDS), 0),
    sus: rows.reduce((total, row) => total + readNumber(row, SUS_BEDS_FIELDS), 0),
    hospitals: countHospitals(rows.length ? rows : allRows),
  };
}

function renderResult({ city, period, beds, sus, hospitals }) {
  output.city.textContent = city;
  output.period.textContent = period;
  output.beds.textContent = formatNumber(beds);
  output.sus.textContent = formatNumber(sus);
  output.hospitals.textContent = formatNumber(hospitals);
  resultEl.classList.remove("hidden");
}

function renderChart(points) {
  chartEl.innerHTML = "";

  if (!points.length) {
    chartNote.textContent = "Sem dados anuais";
    chartPanel.classList.remove("hidden");
    return;
  }

  const max = Math.max(...points.map((point) => point.privateBeds), 1);
  chartNote.textContent = `${points.length} ano(s)`;

  for (const point of points) {
    const row = document.createElement("div");
    row.className = "bar-row";

    const year = document.createElement("span");
    year.textContent = point.year;

    const track = document.createElement("div");
    track.className = "bar-track";

    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.max((point.privateBeds / max) * 100, 2)}%`;
    track.append(fill);

    const value = document.createElement("span");
    value.className = "bar-value";
    value.textContent = formatNumber(point.privateBeds);

    row.append(year, track, value);
    chartEl.append(row);
  }

  chartPanel.classList.remove("hidden");
}

function buildPrivateBedsByYear(rows) {
  const byYear = new Map();

  for (const row of rows) {
    const year = readYear(row);
    if (!year) continue;

    const existingBeds = readNumber(row, EXISTING_BEDS_FIELDS);
    const susBeds = readNumber(row, SUS_BEDS_FIELDS);
    const privateBeds = Math.max(existingBeds - susBeds, 0);

    byYear.set(year, (byYear.get(year) || 0) + privateBeds);
  }

  return [...byYear.entries()]
    .map(([year, privateBeds]) => ({ year, privateBeds }))
    .sort((a, b) => Number(a.year) - Number(b.year));
}

function countHospitals(rows) {
  const ids = rows.map(readHospitalId).filter(Boolean);
  if (ids.length) return new Set(ids).size;

  const names = rows.map((row) => normalize(readField(row, HOSPITAL_NAME_FIELDS))).filter(Boolean);
  if (names.length) return new Set(names).size;

  return rows.length;
}

function readHospitalId(row) {
  return String(readField(row, HOSPITAL_ID_FIELDS) || "").trim();
}

function renderMatches(rows, searchedCity) {
  const cities = [...new Set(rows.map((row) => readField(row, CITY_FIELDS)).filter(Boolean))]
    .filter((city) => normalize(city) !== normalize(searchedCity))
    .slice(0, 6);

  matchesList.innerHTML = "";
  if (!cities.length) {
    matchesEl.classList.add("hidden");
    return;
  }

  for (const city of cities) {
    const item = document.createElement("li");
    const matchButton = document.createElement("button");
    matchButton.type = "button";
    matchButton.textContent = city;
    matchButton.addEventListener("click", () => {
      input.value = city;
      searchCity(city);
    });
    item.append(matchButton);
    matchesList.append(item);
  }

  matchesEl.classList.remove("hidden");
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function setLoading(isLoading) {
  button.disabled = isLoading;
  button.textContent = isLoading ? "Buscando..." : "Buscar";
}

function readField(row, candidates) {
  const entry = Object.entries(row).find(([key]) =>
    candidates.some((candidate) => normalizeKey(key) === normalizeKey(candidate)),
  );
  return entry?.[1] ?? "";
}

function readNumber(row, candidates) {
  const value = readField(row, candidates);
  if (typeof value === "number") return value;
  return Number(String(value).replace(/\./g, "").replace(",", ".")) || 0;
}

function readPeriod(row) {
  return readField(row, PERIOD_FIELDS);
}

function readYear(row) {
  const period = readPeriod(row);
  const match = String(period).match(/(\d{4})/);
  return match?.[1] ?? "";
}

function comparePeriods(a, b) {
  return periodValue(a) - periodValue(b);
}

function periodValue(period) {
  const match = String(period).match(/(\d{4})\D?(\d{1,2})?/);
  if (!match) return 0;
  return Number(match[1]) * 100 + Number(match[2] || 0);
}

function normalize(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

function normalizeKey(value) {
  return normalize(value).replace(/[^A-Z0-9]/g, "");
}

function escapeElasticQuery(value) {
  return String(value).replace(/[+\-=&|><!(){}\[\]^"~*?:\\/]/g, "\\$&");
}

function formatNumber(value) {
  return new Intl.NumberFormat("pt-BR").format(value);
}

const CITY_FIELDS = [
  "MUNICIPIO",
  "MUNICÍPIO",
  "NOME_MUNICIPIO",
  "NOME MUNICIPIO",
  "NOME DO MUNICIPIO",
  "NOME DO MUNICÍPIO",
  "NO_MUNICIPIO",
];

const PERIOD_FIELDS = [
  "COMPETENCIA",
  "COMPETÊNCIA",
  "CO_COMPETENCIA",
  "ANO_COMPETENCIA",
  "ANO COMPETENCIA",
];

const HOSPITAL_ID_FIELDS = [
  "CNES",
  "CO_CNES",
  "COD_CNES",
  "CODIGO_CNES",
  "CODIGO CNES",
];

const HOSPITAL_NAME_FIELDS = [
  "ESTABELECIMENTO",
  "NOME_ESTABELECIMENTO",
  "NOME ESTABELECIMENTO",
  "NO_FANTASIA",
  "NO_RAZAO_SOCIAL",
  "RAZAO_SOCIAL",
];

const EXISTING_BEDS_FIELDS = [
  "LEITOS_EXISTENTES",
  "LEITOS EXISTENTES",
  "QT_LEITOS_EXISTENTES",
  "QT_EXISTENTE",
  "QT_EXIST",
  "QTDE_EXISTENTE",
];

const SUS_BEDS_FIELDS = [
  "LEITOS_SUS",
  "LEITOS SUS",
  "QT_LEITOS_SUS",
  "QT_SUS",
  "QTDE_SUS",
];
