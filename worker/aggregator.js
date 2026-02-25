// worker/aggregator.js (MERGED)
import dotenv from 'dotenv';
dotenv.config();
import pg from 'pg';
import axios from 'axios';
import dayjs from 'dayjs';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

function clamp(v, min=0, max=100){ return Math.max(min, Math.min(max, v)); }
function mapPctToScore(pct){ return clamp(50 + pct/2, 0, 100); } // simple mapping

// compute weighted composite & rocket precursor scores
function computeScores({ marketScore, onchainMetrics, devMetrics, socialMetrics, tokenomicsMetrics }) {
  const onchainScore = onchainMetrics ? onchainMetrics.overall : 50;
  const devScore = devMetrics ? devMetrics.overall : 50;
  const socialScore = socialMetrics ? socialMetrics.overall : 50;
  const tokenomicsScore = tokenomicsMetrics ? tokenomicsMetrics.overall : 50;

  // composite = market (40) + onchain (20) + dev(15) + social(15) + tokenomics(10)
  const composite = Math.round(0.4*marketScore + 0.2*onchainScore + 0.15*devScore + 0.15*socialScore + 0.1*tokenomicsScore);

  // Rocket precursor components (each 0-100):
  const daaScore = onchainMetrics ? onchainMetrics.daa_score : 50;             // Daily active addresses surge
  const feesInTokenScore = onchainMetrics ? onchainMetrics.fees_in_token : 50;
  const burnRateScore = tokenomicsMetrics ? tokenomicsMetrics.burn_rate : 50;
  const liquidityScore = onchainMetrics ? onchainMetrics.liquidity : 50;
  const vestingRiskScore = tokenomicsMetrics ? tokenomicsMetrics.vesting_risk : 25; // lower is better -> invert later

  // rocket = weighted precursors: daa (30), fees (25), burn (20), liquidity (15), vesting (10 inverted)
  const rocketRaw = 0.30*daaScore + 0.25*feesInTokenScore + 0.20*burnRateScore + 0.15*liquidityScore + 0.10*(100 - vestingRiskScore);
  const rocket = Math.round(rocketRaw);

  // combined final score (blend composite + rocket)
  const combined = Math.round(0.55*composite + 0.45*rocket);

  return { composite, rocket, combined, daaScore, feesInTokenScore, burnRateScore, liquidityScore, vestingRiskScore, onchainScore, devScore, socialScore, tokenomicsScore };
}

// helper: basic on-chain proxies using CoinGecko market data (MVP)
async function fetchOnchainProxy(coingeckoId) {
  // Placeholder: we will map price/volume into proxies.
  // For MVP we use volume spikes to simulate DAA and fees
  try {
    const resp = await axios.get(`https://api.coingecko.com/api/v3/coins/${coingeckoId}/market_chart`, { params: { vs_currency:'usd', days:30 }});
    const prices = resp.data.prices;
    const volumes = resp.data.total_volumes;
    const len = prices.length;
    if (len < 8) return null;
    const priceNow = prices[len-1][1];
    const price7 = prices[Math.max(0,len-7)][1];
    const pct7 = ((priceNow - price7)/price7)*100;
    const volNow = volumes[len-1][1];
    const vol7avg = volumes.slice(-7).reduce((s,i)=>s+i[1],0)/7;
    const volPct = ((volNow - vol7avg)/Math.max(1,vol7avg))*100;

    // Map proxies to scores
    const daa_score = clamp(50 + volPct/2, 0, 100); // treat volume spike as DAA proxy
    const fees_in_token = clamp(50 + volPct/3, 0, 100); // proxy
    const liquidity = clamp(50 - Math.abs(pct7)/2, 0, 100); // large price swings mean lower liquidity
    const overall = Math.round((daa_score*0.5 + fees_in_token*0.3 + liquidity*0.2));

    return { overall, daa_score, fees_in_token, liquidity };
  } catch(e) {
    console.error('onchain proxy error', coingeckoId, e.message);
    return null;
  }
}

// placeholder dev metrics (GitHub) using CoinGecko repo link metadata (if available)
async function fetchDevProxy(coingeckoId) {
  // MVP: return neutral 50; later call GitHub API
  return { overall: 50, commits_7d: 0, new_contributors:0 };
}

// placeholder social metrics using CoinGecko community data
async function fetchSocialProxy(coingeckoId) {
  try {
    const r = await axios.get(`https://api.coingecko.com/api/v3/coins/${coingeckoId}`);
    const community = r.data.community_data || {};
    // proxy: community_data.twitter_followers and reddit subscribers normalize (if present)
    const tw = community.twitter_followers || 0;
    const rr = (r.data.community_data && r.data.community_data.reddit_subscribers) || 0;
    // scale into 0-100 using log
    const score = clamp(Math.log10(Math.max(1, tw + rr)) * 20, 0, 100);
    return { overall: Math.round(score) };
  } catch(e) {
    return { overall: 50 };
  }
}

// placeholder tokenomics metrics
async function fetchTokenomicsProxy(coingeckoId) {
  // Use market cap vs supply proxies; for now neutral
  return { overall: 50, burn_rate: 50, vesting_risk: 25 };
}

async function shouldFireAlert(coinId, combinedScore){
  // Simple persistence rule: check last 3 snapshots — if present and rising -> alert
  const rows = (await pool.query('SELECT combined_score FROM signals WHERE coin_id = $1 ORDER BY snapshot_ts DESC LIMIT 6', [coinId])).rows;
  if (!rows.length) return false;
  const last = rows[0].combined_score || 0;
  // Fire if combinedScore > 80 and last was < 70 (spike)
  return combinedScore >= 80 && last < 70;
}

async function createAlertForAllSubscribers(coinId, combinedScore, reason, payload){
  // For MVP create a global (null user) alert and also create per-user alerts for paying subscribers watching this coin
  await pool.query('INSERT INTO alerts (user_id, coin_id, level, reason, payload) VALUES ($1,$2,$3,$4,$5)', [null, coinId, 'watch', reason, payload]);

  // find paying users who either watch the coin or have global subscription (simple: all active subscribers)
  const subs = await pool.query(`SELECT users.id, users.email FROM subscriptions JOIN users on subscriptions.user_id = users.id WHERE subscriptions.status = 'active'`);
  for(const s of subs.rows){
    // If user has watchlist for this coin or global subscription - send per-user alert row
    const wl = (await pool.query('SELECT 1 FROM watchlists WHERE user_id=$1 AND coin_id=$2 LIMIT 1', [s.id, coinId])).rowCount > 0;
    if (wl || true) { // simple: send to all paid users in MVP
      await pool.query('INSERT INTO alerts (user_id, coin_id, level, reason, payload) VALUES ($1,$2,$3,$4,$5)', [s.id, coinId, 'watch', reason, payload]);
      // TODO: send email/web-push to s.email (integrate SendGrid/VAPID)
    }
  }
}

async function runOnce(){
  const coins = (await pool.query('SELECT id, coingecko_id FROM coins')).rows;
  for(const c of coins){
    try {
      // Market score: use 7-day % and volatility
      const marketResp = await axios.get(`https://api.coingecko.com/api/v3/coins/${c.coingecko_id}/market_chart`, { params: { vs_currency:'usd', days:30 }});
      const prices = marketResp.data.prices;
      const volumes = marketResp.data.total_volumes;
      const len = prices.length;
      if (len < 8) continue;
      const priceNow = prices[len-1][1];
      const price7 = prices[Math.max(0,len-7)][1];
      const pct7 = ((priceNow - price7)/price7)*100;
      const volNow = volumes[len-1][1];
      const vol7avg = volumes.slice(-7).reduce((s,i)=>s+i[1],0)/7;
      const volPct = ((volNow - vol7avg)/Math.max(1,vol7avg))*100;

      const marketScore = clamp(50 + pct7, 0, 100);

      const onchainMetrics = await fetchOnchainProxy(c.coingecko_id);
      const devMetrics = await fetchDevProxy(c.coingecko_id);
      const socialMetrics = await fetchSocialProxy(c.coingecko_id);
      const tokenomicsMetrics = await fetchTokenomicsProxy(c.coingecko_id);

      const scores = computeScores({
        marketScore,
        onchainMetrics,
        devMetrics,
        socialMetrics,
        tokenomicsMetrics
      });

      // insert into signals
      await pool.query(`INSERT INTO signals
        (coin_id, snapshot_ts,
         market_score, onchain_score, dev_score, social_score, tokenomics_score,
         daa_score, fees_in_token_score, burn_rate_score, liquidity_score, vesting_risk_score,
         composite_score, rocket_score, combined_score, raw)
       VALUES ($1, now(), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [
         c.id,
         marketScore,
         scores.onchainScore,
         scores.devScore,
         scores.socialScore,
         scores.tokenomicsScore,
         scores.daaScore,
         scores.feesInTokenScore,
         scores.burnRateScore,
         scores.liquidityScore,
         scores.vestingRiskScore,
         scores.composite,
         scores.rocket,
         scores.combined,
         JSON.stringify({ marketProxy: {pct7, volPct}, onchainMetrics, devMetrics, socialMetrics, tokenomicsMetrics })
      ]);

      // check for alert conditions
      if (await shouldFireAlert(c.id, scores.combined)) {
        const reason = `Combined score ${scores.combined} (composite ${scores.composite}, rocket ${scores.rocket})`;
        await createAlertForAllSubscribers(c.id, scores.combined, reason, { scores });
        console.log('ALERT ->', c.coingecko_id, scores.combined);
      }

    } catch (e) {
      console.error('Error processing', c.coingecko_id, e.message);
    }
  }

  console.log('Worker pass complete at', new Date().toISOString());
  process.exit(0);
}

runOnce().catch(e=>{ console.error(e); process.exit(1); });
