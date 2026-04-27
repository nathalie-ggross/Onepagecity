const API_URL = "https://elasticnes.saude.gov.br/leitos/_search";
const MAX_RESULTS = 10000;

module.exports = async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Metodo nao permitido." });
    return;
  }

  const city = String(request.query.cidade || "").trim();

  if (!city) {
    response.status(400).json({ error: "Informe o parametro cidade." });
    return;
  }

  try {
    const elasticResponse = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        size: MAX_RESULTS,
        track_total_hits: true,
        query: {
          query_string: {
            query: escapeElasticQuery(city),
            default_operator: "AND",
          },
        },
      }),
    });

    if (!elasticResponse.ok) {
      const detail = await elasticResponse.text();
      response.status(elasticResponse.status).json({
        error: "Falha ao consultar o ElastiCNES.",
        detail,
      });
      return;
    }

    const data = await elasticResponse.json();
    const rows = (data.hits?.hits || []).map((hit) => hit._source || {});

    response.status(200).json({ rows });
  } catch (error) {
    response.status(500).json({
      error: "Falha ao consultar os dados de leitos.",
      detail: error.message,
    });
  }
};

function escapeElasticQuery(value) {
  return String(value).replace(/[+\-=&|><!(){}\[\]^"~*?:\\/]/g, "\\$&");
}
