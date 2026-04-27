const API_URL = "https://elasticnes.saude.gov.br/leitos/_search";
const MAX_RESULTS = 10000;

module.exports = async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Metodo nao permitido." });
  }

  const city = String(request.query.cidade || "").trim();

  if (!city) {
    return response.status(400).json({ error: "Informe o parametro cidade." });
  }

  try {
    const url = new URL(API_URL);
    url.searchParams.set("source_content_type", "application/json");
    url.searchParams.set(
      "source",
      JSON.stringify({
        size: MAX_RESULTS,
        track_total_hits: true,
        query: {
          query_string: {
            query: escapeElasticQuery(city),
            default_operator: "AND"
          }
        }
      })
    );

    const elasticResponse = await fetch(url.toString(), {
      method: "GET",
      headers: {
        accept: "application/json"
      }
    });

    if (!elasticResponse.ok) {
      const detail = await elasticResponse.text();
      return response.status(elasticResponse.status).json({
        error: "Falha ao consultar o ElastiCNES.",
        detail
      });
    }

    const data = await elasticResponse.json();
    const rows = (data.hits && data.hits.hits ? data.hits.hits : []).map(function (hit) {
      return hit._source || {};
    });

    return response.status(200).json({ rows });
  } catch (error) {
    return response.status(500).json({
      error: "Falha ao consultar os dados de leitos.",
      detail: error.message
    });
  }
};

function escapeElasticQuery(value) {
  return String(value).replace(/[+\-=&|><!(){}\[\]^"~*?:\\/]/g, "\\$&");
}
