const ELASTICNES_URL = "https://elasticnes.saude.gov.br/kibana/internal/bsearch?compress=true";

module.exports = async function handler(request, response) {
  const city = String(request.query.cidade || "").trim();

  if (!city) {
    return response.status(400).json({ error: "Informe o parametro cidade." });
  }

  try {
    const payload = {
      batch: [
        {
          request: {
            params: {
              index: "cnes-leitosh*",
              body: {
                size: 10000,
                sort: [{ "COMPETÊNCIA": { order: "desc", unmapped_type: "boolean" } }],
                fields: [{ field: "*", include_unmapped: "true" }],
                script_fields: {},
                stored_fields: ["*"],
                runtime_mappings: {},
                _source: false,
                query: {
                  bool: {
                    must: [],
                    filter: [
                      { match_phrase: { "STATUS DO ESTABELECIMENTO.keyword": "ATIVO" } },
                      {
                        bool: {
                          should: [
                            { match_phrase: { "NOME DO MUNICÍPIO": city } },
                            { match_phrase: { "NOME DO MUNICÍPIO.keyword": city.toUpperCase() } },
                            { match_phrase: { "MUNICÍPIO": city } },
                            { match_phrase: { "MUNICÍPIO.keyword": city.toUpperCase() } },
                            { query_string: { query: `"${escapeQueryString(city)}"`, fields: ["*"] } }
                          ],
                          minimum_should_match: 1
                        }
                      },
                      { exists: { field: "CÓDIGO DO MUNICÍPIO.keyword" } },
                      {
                        range: {
                          "COMPETÊNCIA": {
                            format: "strict_date_optional_time",
                            gte: "2016-01-01T00:00:00.000Z",
                            lte: "now"
                          }
                        }
                      }
                    ],
                    should: [],
                    must_not: []
                  }
                }
              },
              preference: Date.now()
            }
          },
          options: {
            strategy: "ese",
            isSearchStored: false
          }
        }
      ]
    };

    const elasticResponse = await fetch(ELASTICNES_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "kbn-xsrf": "true"
      },
      body: JSON.stringify(payload)
    });

    const text = await elasticResponse.text();

    if (!elasticResponse.ok) {
      return response.status(elasticResponse.status).json({
        error: "Falha ao consultar o ElastiCNES.",
        detail: text.slice(0, 1000)
      });
    }

    const rows = extractRows(text);

    return response.status(200).json({ rows });
  } catch (error) {
    return response.status(500).json({
      error: "Falha ao consultar os dados de leitos.",
      detail: error.message
    });
  }
};

function extractRows(text) {
  const jsonItems = [];

  try {
    jsonItems.push(JSON.parse(text));
  } catch {
    for (const line of text.split(/\r?\n/).filter(Boolean)) {
      try {
        jsonItems.push(JSON.parse(line));
      } catch {}
    }
  }

  const hits = [];
  for (const item of jsonItems) {
    collectHits(item, hits);
  }

  return hits.map(hitToRow);
}

function collectHits(value, hits) {
  if (!value || typeof value !== "object") return;

  if (Array.isArray(value)) {
    value.forEach(function (item) {
      collectHits(item, hits);
    });
    return;
  }

  if (Array.isArray(value.hits)) {
    for (const hit of value.hits) {
      if (hit && (hit.fields || hit._source)) {
        hits.push(hit);
      }
    }
  }

  for (const child of Object.values(value)) {
    collectHits(child, hits);
  }
}

function hitToRow(hit) {
  const row = {};

  if (hit._source) {
    Object.assign(row, hit._source);
  }

  if (hit.fields) {
    for (const key of Object.keys(hit.fields)) {
      const value = hit.fields[key];
      row[key] = Array.isArray(value) ? value[0] : value;
    }
  }

  return row;
}

function escapeQueryString(value) {
  return String(value).replace(/[+\-=&|><!(){}\[\]^"~*?:\\/]/g, "\\$&");
}
