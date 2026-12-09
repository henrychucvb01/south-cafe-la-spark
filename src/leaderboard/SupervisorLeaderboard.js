import useGameRewards from "../octoberGames/useGameRewards";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import "./supervisorLeaderboard.css";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function toDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getSeason(now = new Date()) {
  // SPARK competition year follows the operating year, beginning in August.
  // The championship intentionally freezes after the first week of June.
  const startYear = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    startYear,
    endYear: startYear + 1,
    start: `${startYear}-08-01`,
    end: `${startYear + 1}-06-07`,
    label: `${startYear}–${String(startYear + 1).slice(-2)}`,
  };
}

function getSeasonMonths(season) {
  const values = [];
  for (let month = 7; month <= 11; month += 1) {
    values.push({ year: season.startYear, month });
  }
  for (let month = 0; month <= 5; month += 1) {
    if (season.endYear === 2027 && month === 0) continue;
    values.push({ year: season.endYear, month });
  }
  return values;
}

function monthKey(year, month) {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

const isWinterCup = (year, month) => year === 2026 && month === 11;
const monthLabel = ({ year, month }) => isWinterCup(year, month)
  ? "December 2026–January 2027"
  : `${MONTH_NAMES[month]} ${year}`;

function monthBounds(year, month, season) {
  const first = new Date(year, month, 1);
  const last = new Date(year, month + (isWinterCup(year, month) ? 2 : 1), 0);
  let start = toDateKey(first);
  let end = toDateKey(last);

  if (start < season.start) start = season.start;
  if (end > season.end) end = season.end;

  return { start, end };
}

function rankScores(schools, scoreMap) {
  const sorted = schools
    .map((school) => ({
      id: String(school.id),
      schoolName: school.school_name,
      locationCode: school.location_code,
      points: Number(scoreMap.get(String(school.id)) || 0),
    }))
    .sort((a, b) => b.points - a.points || a.schoolName.localeCompare(b.schoolName));

  let priorPoints = null;
  let priorRank = 0;
  return sorted.map((row, index) => {
    const rank = priorPoints === row.points ? priorRank : index + 1;
    priorPoints = row.points;
    priorRank = rank;
    return { ...row, rank };
  });
}

function sumPoints(points, start, end, earnedOnly = false) {
  const totals = new Map();
  points.forEach((row) => {
    const date = row.service_date || String(row.created_at || "").slice(0, 10);
    if (!date || date < start || date > end) return;
    const id = String(row.location_id);
    totals.set(id, Number(totals.get(id) || 0) + Number((earnedOnly ? row.earned_points ?? row.points : row.points) || 0));
  });
  return totals;
}

export function monthlyBand(row) {
  return row.rank <= 5 ? "cup-top-five" : row.rank <= 17 ? "cup-top-seventeen" : "";
}

function Movement({ value }) {
  if (!value) return <span className="spark-leaderboard-movement same">—</span>;
  if (value > 0) {
    return <span className="spark-leaderboard-movement up">▲ {value}</span>;
  }
  return <span className="spark-leaderboard-movement down">▼ {Math.abs(value)}</span>;
}

export async function fetchAllSeasonPoints(start, end, signal) {
  const pageSize = 1000;
  const allRows = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from("spark_points_scoring")
      .select("location_id, points, earned_points, service_date, created_at")
      .gte("service_date", start)
      .lte("service_date", end)
      .order("service_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1)
      .abortSignal(signal);

    if (error) throw error;
    const rows = data || [];
    allRows.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

function isDemoSchool(school) {
  return String(school?.school_name || "").trim().toLowerCase() === "test high school";
}

export default function SupervisorLeaderboard({ onClose, embedded = false, compact = false, currentLocationId = null, location, employee, managerPin, supervisorPin }) {
  const gamePreview=useGameRewards({location,employee,managerPin,supervisorPin});
  const season = useMemo(() => getSeason(), []);
  const seasonMonths = useMemo(() => getSeasonMonths(season), [season]);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const initialMonth = useMemo(() => {
    const current = seasonMonths.find(
      (item) => {
        const { start, end } = monthBounds(item.year, item.month, season);
        return (start <= today && today <= end) || monthKey(item.year, item.month) === today.slice(0, 7);
      }
    );
    return current || seasonMonths[0];
  }, [season, seasonMonths, today]);

  const [view, setView] = useState(compact ? "month" : "season");
  const [selectedMonthKey, setSelectedMonthKey] = useState(
    monthKey(initialMonth.year, initialMonth.month)
  );
  const [schools, setSchools] = useState([]);
  const [points, setPoints] = useState([]);
  const [finalMonths, setFinalMonths] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestRef = useRef({ id: 0, controller: null });
  const mountedRef = useRef(false);

  const loadLeaderboard = useCallback(async () => {
    requestRef.current.controller?.abort();
    const controller = new AbortController();
    const requestId = requestRef.current.id + 1;
    requestRef.current = { id: requestId, controller };
    setLoading(true);
    setError("");
    try {
      const [{ data: locationRows, error: locationError }, pointRows, finished] = await Promise.all([
        supabase
          .from("locations")
          .select("id, school_name, location_code")
          .eq("active", true)
          .order("school_name")
          .abortSignal(controller.signal),
        fetchAllSeasonPoints(season.start, season.end, controller.signal),
        supabase.rpc("spark_monthly_cup_standings", { p_start: season.start, p_end: season.end }).abortSignal(controller.signal),
      ]);

      if (locationError) throw locationError;
      if (finished.error) throw finished.error;
      const competitionSchools = (locationRows || []).filter(
        (school) => !isDemoSchool(school)
      );
      const competitionIds = new Set(
        competitionSchools.map((school) => String(school.id))
      );
      if (!mountedRef.current || requestRef.current.id !== requestId) return;
      setSchools(competitionSchools);
      setFinalMonths(finished.data || []);
      setPoints(
        (pointRows || []).filter((row) =>
          competitionIds.has(String(row.location_id))
        )
      );
    } catch (err) {
      if (controller.signal.aborted || !mountedRef.current || requestRef.current.id !== requestId) return;
      console.error("SPARK leaderboard load error:", err);
      setError(err.message || "Could not load the SPARK leaderboard.");
    } finally {
      if (mountedRef.current && requestRef.current.id === requestId) {
        setLoading(false);
        requestRef.current.controller = null;
      }
    }
  }, [season.end, season.start]);

  useEffect(() => {
    mountedRef.current = true;
    loadLeaderboard();
    return () => {
      mountedRef.current = false;
      requestRef.current.controller?.abort();
    };
  }, [loadLeaderboard]);

  const selectedMonth = useMemo(() => {
    return seasonMonths.find(
      (item) => monthKey(item.year, item.month) === selectedMonthKey
    ) || seasonMonths[0];
  }, [seasonMonths, selectedMonthKey]);

  const calculations = useMemo(() => {
    if (!schools.length) {
      return { seasonRows: [], monthRows: [], monthlyWinners: [], seasonLeaders: [] };
    }

    const month = selectedMonth;
    const bounds = monthBounds(month.year, month.month, season);
    const previewPoints=[...points,...gamePreview.rewards];
    const monthScores = sumPoints(previewPoints, bounds.start, bounds.end, true);
    const seasonToDateEnd = today < season.end ? today : season.end;
    const seasonScores = sumPoints(previewPoints, season.start, seasonToDateEnd);

    const currentMonthEnd = bounds.end < seasonToDateEnd ? bounds.end : seasonToDateEnd;
    const currentMonthSeasonScores = sumPoints(previewPoints, season.start, currentMonthEnd);
    const currentMonthSeasonRanks = rankScores(schools, currentMonthSeasonScores);
    const currentRankMap = new Map(currentMonthSeasonRanks.map((row) => [row.id, row.rank]));

    const selectedIndex = seasonMonths.findIndex(
      (item) => monthKey(item.year, item.month) === selectedMonthKey
    );
    let previousRankMap = new Map();
    if (selectedIndex > 0) {
      const previous = seasonMonths[selectedIndex - 1];
      const previousBounds = monthBounds(previous.year, previous.month, season);
      const previousScores = sumPoints(previewPoints, season.start, previousBounds.end);
      previousRankMap = new Map(rankScores(schools, previousScores).map((row) => [row.id, row.rank]));
    }

    const finalRows = finalMonths.filter(row => row.month === `${selectedMonthKey}-01`).map(row => ({
      id: String(row.location_id), schoolName: row.school_name, locationCode: row.location_code,
      points: Number(row.points), rank: Number(row.rank),
      earnedPoints: row.monthly_points_earned == null ? null : Number(row.monthly_points_earned),
      ledgerVerified: row.ledger_verified !== false
    }));
    const finalBySchool = new Map(finalRows.map(row => [row.id, row]));
    const seasonRows = rankScores(schools, seasonScores).map((row) => {
      const selectedCurrentRank = currentRankMap.get(row.id);
      const previousRank = previousRankMap.get(row.id);
      return {
        ...row,
        movement:
          selectedIndex > 0 && previousRank && selectedCurrentRank
            ? previousRank - selectedCurrentRank
            : 0,
        monthPoints: finalBySchool.get(row.id)?.earnedPoints ?? finalBySchool.get(row.id)?.points ?? Number(monthScores.get(row.id) || 0),
      };
    });

    const previewFinal = finalRows.length && gamePreview.rewards.length ? rankScores(schools, new Map(finalRows.map(row=>[row.id,row.points+gamePreview.rewards.filter(r=>String(r.location_id)===row.id && r.service_date>=bounds.start && r.service_date<=bounds.end).reduce((n,r)=>n+Number(r.points),0)]))) : finalRows;
    const monthRows = (previewFinal.length ? previewFinal : rankScores(schools, monthScores)).map((row) => ({
      ...row,
      seasonRank: currentRankMap.get(row.id) || "—",
    }));

    const publishedMonth = finalRows.length > 0;
    const bestMonth = monthRows.length ? monthRows[0].points : 0;
    const monthlyWinners = monthRows.filter((row) => row.points === bestMonth && bestMonth > 0);
    const bestSeason = seasonRows.length ? seasonRows[0].points : 0;
    const seasonLeaders = seasonRows.filter((row) => row.points === bestSeason && bestSeason > 0);

    return { seasonRows, monthRows, monthlyWinners, seasonLeaders, publishedMonth };
  }, [schools, points, gamePreview.rewards, finalMonths, selectedMonth, selectedMonthKey, season, seasonMonths, today]);

  const selectedBounds = monthBounds(selectedMonth.year, selectedMonth.month, season);
  const monthComplete = today > selectedBounds.end;
  const seasonComplete = today > season.end;
  const selectedMonthLabel = monthLabel(selectedMonth);

  const latestFinishedMonth = [...seasonMonths].reverse().find(item => monthBounds(item.year,item.month,season).end < today);
  const latestResultsKey = latestFinishedMonth ? monthKey(latestFinishedMonth.year,latestFinishedMonth.month) : null;
  const seenKey = `spark-monthly-results-seen-${currentLocationId || 'supervisor'}`;
  const [seenResults,setSeenResults] = useState(() => { try { return localStorage.getItem(seenKey); } catch { return null; } });
  const showMonthlyResults = () => {
    setSelectedMonthKey(latestResultsKey); setView('month'); setSeenResults(latestResultsKey);
    try { localStorage.setItem(seenKey,latestResultsKey); } catch { /* Highlight still works when storage is unavailable. */ }
  };
  const monthlyHighlight = latestFinishedMonth && !loading && !error && <div className={`spark-monthly-highlight ${seenResults !== latestResultsKey ? 'is-new' : ''}`}>
    <span className="spark-monthly-highlight-icon" aria-hidden="true">✦</span>
    <div><span className="spark-monthly-highlight-kicker">{seenResults !== latestResultsKey ? 'NEW MONTHLY RESULTS' : 'MONTHLY RESULTS'}</span><strong>{monthLabel(latestFinishedMonth)} standings are ready</strong><p>See where your school finished in the Cup.</p></div>
    <button type="button" onClick={showMonthlyResults}>View results →</button>
  </div>;

  const rows = view === "season" ? calculations.seasonRows : calculations.monthRows;

  if (compact) {
    const monthlyRows = calculations.monthRows;
    const currentSchoolIndex = monthlyRows.findIndex(
      (row) => String(row.id) === String(currentLocationId)
    );
    const currentSchool = currentSchoolIndex >= 0 ? monthlyRows[currentSchoolIndex] : null;
    const nextHigherSchool = currentSchool
      ? [...monthlyRows]
          .slice(0, currentSchoolIndex)
          .reverse()
          .find((row) => row.points > currentSchool.points)
      : null;
    const pointsToMoveUp = nextHigherSchool
      ? nextHigherSchool.points - currentSchool.points + 1
      : null;

    return (
      <section className="dashboard-card spark-daily-leaderboard" aria-label={`SPARK Leaderboard - ${selectedMonthLabel}`} aria-busy={loading}>
        <div className="spark-daily-leaderboard-heading">
          <div>
            <div className="dashboard-small-label">{monthComplete ? "MONTHLY RESULTS" : "CURRENT MONTH · IN PROGRESS"}</div>
            <h2>🏆 SPARK Leaderboard — {selectedMonthLabel}</h2>
            <p>Monthly SPARK points across all area schools.</p>{gamePreview.enabled&&<p>Development preview: includes October Games test rewards. Live Cup totals are unchanged.</p>}{gamePreview.error&&<p role="alert">Game test points could not refresh: {gamePreview.error}</p>}
          </div>
          <button type="button" className="spark-leaderboard-refresh" onClick={loadLeaderboard} disabled={loading}>↻ Refresh</button>
        </div>

        {gamePreview.enabled&&<p>Development preview includes October Games test rewards; live Cup totals are unchanged.</p>}{gamePreview.error&&<p role="alert">Game test points could not refresh: {gamePreview.error}</p>}{monthlyHighlight}
        <label className="spark-leaderboard-month-picker"><span>Standings period</span><select value={selectedMonthKey} onChange={event => setSelectedMonthKey(event.target.value)}>{seasonMonths.filter(item => monthBounds(item.year,item.month,season).start <= today).map(item => <option key={monthKey(item.year,item.month)} value={monthKey(item.year,item.month)}>{monthLabel(item)}{monthBounds(item.year,item.month,season).end >= today ? " · In progress" : ""}</option>)}</select></label>

        {error ? (
          <div className="spark-leaderboard-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={loadLeaderboard}>Try again</button>
          </div>
        ) : loading ? (
          <div className="spark-leaderboard-loading">Loading monthly standings…</div>
        ) : (
          <div className="spark-daily-leaderboard-table-wrap">
            <table className="spark-daily-leaderboard-table">
              <thead><tr><th>Rank</th><th>School</th><th>Monthly Points Earned</th></tr></thead>
              <tbody>
                {monthlyRows.map((row) => {
                  const isCurrentSchool = String(row.id) === String(currentLocationId);
                  return (
                    <tr key={row.id} className={`${monthlyBand(row)}${isCurrentSchool ? " current-school" : ""}`}>
                      <td className="spark-leaderboard-rank">{row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : row.rank}</td>
                      <td className="spark-daily-leaderboard-school">
                        <strong>{row.schoolName}</strong>
                        {isCurrentSchool && <span>Your school{monthComplete ? "" : pointsToMoveUp ? ` • ${pointsToMoveUp} point${pointsToMoveUp === 1 ? "" : "s"} to move up` : " • Currently leading"}</span>}
                      </td>
                      <td className="spark-leaderboard-points">{(row.earnedPoints ?? row.points).toLocaleString()}{row.ledgerVerified===false&&<small> · Published total</small>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }

  return (
    <div
      className={`spark-leaderboard-page${embedded ? " embedded" : ""}`}
      role={embedded ? undefined : "dialog"}
      aria-modal={embedded ? undefined : "true"}
      aria-label="SPARK Leaderboard"
      aria-busy={loading}
    >
      <header className="spark-leaderboard-header">
        <div>
          <div className="spark-leaderboard-kicker">SOUTH CAFÉ LA · SPARK LEAGUE</div>
          <h1>School Leaderboard</h1>
          <p>{season.label} competition · standings freeze June 7, {season.endYear}</p>
        </div>
        <div className="spark-leaderboard-header-actions">
          <button type="button" className="spark-leaderboard-refresh" onClick={loadLeaderboard} disabled={loading}>
            ↻ Refresh
          </button>
          {!embedded && (
            <button type="button" className="spark-leaderboard-close" onClick={onClose}>
              ← Command Center
            </button>
          )}
        </div>
      </header>

      <main className="spark-leaderboard-main">
        {gamePreview.enabled&&<p>Development preview includes October Games test rewards; live Cup totals are unchanged.</p>}{gamePreview.error&&<p role="alert">Game test points could not refresh: {gamePreview.error}</p>}{monthlyHighlight}
        <section className="spark-leaderboard-trophies">
          <div className="spark-leaderboard-trophy-card monthly">
            <div className="spark-leaderboard-trophy-icon">🏆</div>
            <div>
              <small>{monthComplete ? "MONTHLY CHAMPION" : "MONTHLY LEADER"}</small>
              <strong>
                {loading
                  ? "Loading standings…"
                  : calculations.monthlyWinners.length
                  ? calculations.monthlyWinners.map((row) => row.schoolName).join(" · ")
                  : "No points yet"}
              </strong>
              <span>{selectedMonthLabel}</span>
            </div>
          </div>

          <div className="spark-leaderboard-trophy-card season">
            <div className="spark-leaderboard-trophy-icon">🏆</div>
            <div>
              <small>{seasonComplete ? "SEASON CHAMPION" : "SEASON LEADER"}</small>
              <strong>
                {loading
                  ? "Loading standings…"
                  : calculations.seasonLeaders.length
                  ? calculations.seasonLeaders.map((row) => row.schoolName).join(" · ")
                  : "No points yet"}
              </strong>
              <span>{season.label} SPARK League</span>
            </div>
          </div>
        </section>

        <section className="spark-leaderboard-card">
          <div className="spark-leaderboard-controls">
            <div className="spark-leaderboard-tabs" role="tablist" aria-label="Leaderboard view">
              <button
                type="button"
                className={view === "season" ? "active" : ""}
                onClick={() => setView("season")}
              >
                Season Standings
              </button>
              <button
                type="button"
                className={view === "month" ? "active" : ""}
                onClick={() => setView("month")}
              >
                Monthly Cup
              </button>
            </div>

            <label className="spark-leaderboard-month-picker">
              <span>Standings period</span>
              <select value={selectedMonthKey} onChange={(event) => setSelectedMonthKey(event.target.value)}>
                {seasonMonths.map((item) => {
                  const key = monthKey(item.year, item.month);
                  const bounds = monthBounds(item.year, item.month, season);
                  return (
                    <option key={key} value={key} disabled={bounds.start > today}>
                      {monthLabel(item)}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className="spark-leaderboard-table-title">
            <div>
              <h2>{view === "season" ? "Season Table" : `${selectedMonthLabel} Cup`}</h2>
              <p>
                {view === "season"
                  ? `Cumulative SPARK points. Movement compares the season position at the end of ${selectedMonthLabel} with the previous Cup.`
                  : `SPARK points earned during ${selectedMonthLabel}.${calculations.publishedMonth ? " Rankings show the published Cup results." : ""}`}
              </p>
            </div>
            <div className="spark-leaderboard-no-bonus">Trophies add 0 bonus points</div>
          </div>

          {error ? (
            <div className="spark-leaderboard-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={loadLeaderboard}>Try again</button>
            </div>
          ) : loading ? (
            <div className="spark-leaderboard-loading">Loading standings…</div>
          ) : (
            <div className="spark-leaderboard-table-wrap">
              <table className="spark-leaderboard-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    {view === "season" && <th>Movement</th>}
                    <th>School</th>
                    {view === "month" && <th>Season Rank</th>}
                    {view === "season" && <th>Cup Pts</th>}
                    <th>{view === "season" ? "Season Pts" : "Monthly Pts"}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className={view === "month" ? monthlyBand(row) : row.rank <= 3 ? `top-${row.rank}` : ""}>
                      <td className="spark-leaderboard-rank">
                        {row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : row.rank}
                      </td>
                      {view === "season" && (
                        <td><Movement value={row.movement} /></td>
                      )}
                      <td>
                        <div className="spark-leaderboard-school">
                          <strong>{row.schoolName}</strong>
                          <span>Location {row.locationCode}</span>
                        </div>
                      </td>
                      {view === "month" && <td className="spark-leaderboard-number">{row.seasonRank}</td>}
                      {view === "season" && (
                        <td className="spark-leaderboard-number muted">{row.monthPoints.toLocaleString()}</td>
                      )}
                      <td className="spark-leaderboard-points">{(row.earnedPoints ?? row.points).toLocaleString()}{row.ledgerVerified===false&&<small> · Published total</small>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
