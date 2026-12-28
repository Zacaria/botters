// Bit-exact C port of sim.js for offline arena searches (same hash, checked by test/native-parity.test.js). Two fixed gambit lists, no hand orders.
// stdin, one job per line: id seed planets seconds roll breedA breedB counter capture big shield late nA {cond then p}*nA nB {cond then p}*nB
// stdout, one line per job: id winner reason tick unitsA unitsB planetsA planetsB hash
// Any change to sim.js combat, planets or doctrine must be made here too.
#include <immintrin.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { W = 1200, H = 700, TPS = 20, CELL = 26, GW = 47, GH = 27, MAXPER = 4000, N = 8000, MAXBATS = 14, THINK = 10, MAXB = 65536, MAXP = 32 };
#define SIGHT 26.0
#define REACH 5.0
#define SEP 5.0
#define NEAR 40.0
static const double SPEED[3] = {1.7, 1.1, 0.7}, HP[3] = {0.6, 1, 2.6}, DMG[3] = {0.05, 0.05, 0.03}, PUSH[3] = {0.6, 1, 2.2};
enum { BIGGER, ATTACKED, ALLY, WEAKER, SMALL, BIG, FREE, ENEMY, ALWAYS, PLANET };
enum { GO, FLANK, RETREAT, SPLIT, HOLD };

typedef struct { int cond, then; double p; } Rule;
typedef struct { int side, n, hasvia, busy; double tx, ty, cx, cy, vx, vy; long hit; long key; } Bat;
typedef struct { double x, y, r, prog, acc; int owner, by, pres[2]; } Planet;
typedef struct { double x, y; int bat, id, side; } Target; // bat = 1 for a battalion, 0 for a planet

static uint32_t rng;
static int tick, endTick, ended, winner, wipe, nbats, nplanets, nlive, liveIds[MAXB];
static float x[N], y[N], vx[N], vy[N], hp[N], dmg[N];
static uint8_t role[N], alive[N];
static uint16_t bat[N];
static Bat bats[MAXB];
static Planet planets[MAXP];
static Rule rules[2][16];
static int nrules[2], fromHome[2][MAXP]; // planets other than the homes, by distance to each home
static int breed[2], late; // late: only the units planets breed take the side's role
static double counter, capture, big, shield;

static inline double rnd(void) { rng = rng * 1664525u + 1013904223u; return rng / 4294967296.0; }
static inline double d2(double ax, double ay, double bx, double by) { double a = ax - bx, b = ay - by; return a * a + b * b; }
static inline double clamp(double v, double lo, double hi) { v = v > lo ? v : lo; return v < hi ? v : hi; }
static inline int fighting(const Bat *o) { return tick - o->hit < THINK * 2; }

static int newBat(int side) {
  if (nbats >= MAXB) { fprintf(stderr, "too many battalions\n"); exit(1); }
  bats[nbats] = (Bat){ .side = side, .hit = -1000000000L, .key = -1 };
  liveIds[nlive++] = nbats;
  return nbats++;
}
static int spawn(int side, double px, double py, int b) {
  for (int i = side * MAXPER; i < (side + 1) * MAXPER; i++) if (!alive[i]) {
    double r = rnd();
    alive[i] = 1; bat[i] = b; role[i] = breed[side] >= 0 && (!late || tick) ? breed[side] : r < 0.25 ? 0 : r < 0.75 ? 1 : 2; hp[i] = HP[role[i]];
    x[i] = clamp(px, 0, W - 1); y[i] = clamp(py, 0, H - 1); vx[i] = vy[i] = 0; bats[b].n++;
    return 1;
  }
  return 0;
}
#define EACH_LIVE(o, SIDE) for (int li_ = 0; li_ < nlive; li_++) for (Bat *o = &bats[liveIds[li_]]; o && o->n > 0 && o->side == (SIDE); o = NULL)
static int liveCount(int side) { int n = 0; EACH_LIVE(o, side) n++; return n; }

static int detach(int b) {
  Bat *o = &bats[b];
  if (o->n < 2 || liveCount(o->side) >= MAXBATS) return -1;
  int id = newBat(o->side), k = 0; Bat *q = &bats[id];
  q->tx = o->tx; q->ty = o->ty; q->hasvia = o->hasvia; q->vx = o->vx; q->vy = o->vy; q->cx = o->cx; q->cy = o->cy;
  for (int i = 0; i < N; i++) if (alive[i] && bat[i] == b && (k++ & 1)) { bat[i] = id; q->n++; o->n--; }
  return q->n ? id : -1;
}
static void flankAt(Bat *o, const Bat *q) {
  double ax = q->cx - o->cx, ay = q->cy - o->cy; const Bat *ally = NULL;
  EACH_LIVE(f, o->side) if (!ally && f != o && fighting(f) && d2(f->cx, f->cy, q->cx, q->cy) < 120 * 120) ally = f;
  if (ally) { ax = q->cx - ally->cx; ay = q->cy - ally->cy; }
  double d = sqrt(ax * ax + ay * ay); if (!d) d = 1;
  double ux = ax / d, uy = ay / d, sgn = (o->cx - q->cx) * -uy + (o->cy - q->cy) * ux >= 0 ? 1 : -1;
  o->hasvia = 1; o->vx = clamp(q->cx - uy * sgn * 170, 20, W - 20); o->vy = clamp(q->cy + ux * sgn * 170, 20, H - 20);
  o->tx = clamp(q->cx + ux * 30, 20, W - 20); o->ty = clamp(q->cy + uy * 30, 20, H - 20);
}
static int asBat(const Bat *q, Target *t) { if (!q) return 0; *t = (Target){ q->cx, q->cy, 1, (int)(q - bats), q->side }; return 1; }
static int nearPlanet(const Bat *o, int want, double max, Target *t) { // want: -1 free, 0/1 owner, 2 ours and attacked
  double bd = max * max; int best = -1;
  for (int k = 0; k < nplanets; k++) {
    const Planet *p = &planets[k]; double d = d2(p->x, p->y, o->cx, o->cy);
    if (d < bd && (want == 2 ? p->owner == o->side && p->pres[1 - o->side] > 0 : want < 0 ? p->owner < 0 : p->owner == want)) { bd = d; best = k; }
  }
  if (best < 0) return 0;
  *t = (Target){ planets[best].x, planets[best].y, 0, best, -1 }; return 1;
}
static int test(const Bat *o, const Rule *r, Target *t) {
  double p = r->p, bd; const Bat *best = NULL;
#define NEAREST(SIDE, OK, MAX) bd = (MAX) * (MAX); EACH_LIVE(q, SIDE) { double d = d2(q->cx, q->cy, o->cx, o->cy); if (d < bd && (OK)) { bd = d; best = q; } }
  switch (r->cond) {
    case BIGGER: NEAREST(1 - o->side, q->n >= p * o->n, 180.0) return asBat(best, t);
    case WEAKER: NEAREST(1 - o->side, q->n <= p * o->n, 260.0) return asBat(best, t);
    case ATTACKED: return nearPlanet(o, 2, p, t);
    case FREE: return nearPlanet(o, -1, p, t);
    case ENEMY: return nearPlanet(o, 1 - o->side, p, t);
    case ALLY: {
      if (fighting(o)) return 0;
      NEAREST(o->side, q != o && fighting(q), p) const Bat *f = best; if (!f) return 0;
      best = NULL; bd = INFINITY; EACH_LIVE(q, 1 - o->side) { double d = d2(q->cx, q->cy, f->cx, f->cy); if (d < bd) { bd = d; best = q; } }
      return asBat(best, t);
    }
    case SMALL: if (!(o->n < p)) return 0; NEAREST(o->side, q != o, 5000.0) return asBat(best, t);
    case BIG: return o->n > p ? asBat(o, t) : 0;
    case PLANET: {
      int k = (int)p - 1; if (k < 0 || k >= nplanets - 2) return 0;
      const Planet *q = &planets[fromHome[o->side][k]]; if (q->owner == o->side) return 0;
      *t = (Target){ q->x, q->y, 0, (int)(q - planets), -1 }; return 1;
    }
    default: return asBat(o, t);
  }
}
static void act(Bat *o, int then, const Target *t, long key) {
  int fresh = key != o->key, self = t->bat && &bats[t->id] == o; o->key = key;
  if (then == GO) {
    o->hasvia = 0; o->tx = t->x; o->ty = t->y;
    if (t->bat && !self && t->side == o->side && d2(t->x, t->y, o->cx, o->cy) < 45 * 45) {
      int from = o - bats; for (int i = 0; i < N; i++) if (alive[i] && bat[i] == from) bat[i] = t->id;
      bats[t->id].n += o->n; o->n = 0;
    }
  } else if (then == FLANK) { if (fresh && t->bat && t->side != o->side) flankAt(o, &bats[t->id]); }
  else if (then == HOLD) { if (fresh) { o->hasvia = 0; o->tx = o->cx; o->ty = o->cy; } }
  else if (then == RETREAT) {
    const Bat *f = NULL; EACH_LIVE(q, o->side) if (q != o && q->n >= o->n / 2.0 && (!f || d2(q->cx, q->cy, o->cx, o->cy) < d2(f->cx, f->cy, o->cx, o->cy))) f = q;
    const Planet *h = NULL; for (int k = 0; k < nplanets; k++) { const Planet *p = &planets[k]; if (p->owner == o->side && (!h || d2(p->x, p->y, o->cx, o->cy) < d2(h->x, h->y, o->cx, o->cy))) h = p; }
    if (!h) h = &planets[o->side];
    o->hasvia = 0; o->tx = f ? f->cx : h->x; o->ty = f ? f->cy : h->y;
  } else {
    int nb = detach(o - bats); if (nb < 0) return;
    int a = -1, b = -1; double da = 0, db = 0; // nearest and second-nearest planets we do not own (ties by id)
    for (int k = 0; k < nplanets; k++) if (planets[k].owner != o->side) {
      double d = d2(planets[k].x, planets[k].y, o->cx, o->cy);
      if (a < 0 || d < da) { b = a; db = da; a = k; da = d; } else if (b < 0 || d < db) { b = k; db = d; }
    }
    int t2 = b >= 0 ? b : a; Bat *q = &bats[nb];
    if (t2 >= 0) { q->tx = planets[t2].x; q->ty = planets[t2].y; q->hasvia = 0; }
    q->busy = tick + 300; o->key = -1;
  }
}
static void totals(int n[2], int pl[2]) {
  n[0] = n[1] = pl[0] = pl[1] = 0;
  for (int i = 0; i < N; i++) if (alive[i]) n[i >= MAXPER]++;
  for (int k = 0; k < nplanets; k++) if (planets[k].owner >= 0) pl[planets[k].owner]++;
}
static void think(void) {
  int m = 0; // battalions never come back from zero units: forget them
  for (int k = 0; k < nlive; k++) if (bats[liveIds[k]].n > 0) liveIds[m++] = liveIds[k];
  nlive = m;
  for (int k = 0; k < nlive; k++) { Bat *o = &bats[liveIds[k]]; o->cx = o->cy = 0; o->n = 0; }
  double px[MAXP], py[MAXP], R2[MAXP];
  for (int k = 0; k < nplanets; k++) { Planet *p = &planets[k]; p->pres[0] = p->pres[1] = 0; px[k] = p->x; py[k] = p->y; R2[k] = (p->r + NEAR) * (p->r + NEAR); }
  for (int i = 0; i < N; i++) if (alive[i]) {
    Bat *o = &bats[bat[i]]; double ux = x[i], uy = y[i]; int side = i >= MAXPER; o->cx += ux; o->cy += uy; o->n++;
    for (int k = 0; k < nplanets; k += 8) {
      __m512d dx = _mm512_sub_pd(_mm512_loadu_pd(px + k), _mm512_set1_pd(ux)), dy = _mm512_sub_pd(_mm512_loadu_pd(py + k), _mm512_set1_pd(uy));
      unsigned hit = _mm512_cmp_pd_mask(_mm512_add_pd(_mm512_mul_pd(dx, dx), _mm512_mul_pd(dy, dy)), _mm512_loadu_pd(R2 + k), _CMP_LT_OQ);
      if (nplanets - k < 8) hit &= (1u << (nplanets - k)) - 1;
      for (; hit; hit &= hit - 1) planets[k + __builtin_ctz(hit)].pres[side]++;
    }
  }
  for (int k = 0; k < nlive; k++) { Bat *o = &bats[liveIds[k]]; if (o->n) { o->cx /= o->n; o->cy /= o->n; if (o->hasvia && d2(o->cx, o->cy, o->vx, o->vy) < 70 * 70) o->hasvia = 0; } }

  for (int k = 0; k < nplanets; k++) {
    Planet *p = &planets[k]; int a = p->pres[0], b = p->pres[1], side = a >= 8 && !b ? 0 : b >= 8 && !a ? 1 : -1;
    if (side >= 0) {
      double rate = capture > 0 ? capture : fmin(12, 2 + p->pres[side] / 40.0);
      if (p->owner == side) p->prog = fmin(100, p->prog + rate);
      else if (p->owner >= 0) { p->prog -= rate; if (p->prog <= 0) { p->owner = -1; p->prog = 0; p->by = side; } }
      else { if (p->by != side) { p->by = side; p->prog = 0; } p->prog += rate; if (p->prog >= 100) { p->owner = side; p->prog = 100; p->acc = 0; } }
    }
    if (p->owner >= 0 && !p->pres[1 - p->owner]) {
      p->acc += p->r * 0.06;
      int o = -1; double bd = 140 * 140;
      EACH_LIVE(q, p->owner) { double d = d2(q->cx, q->cy, p->x, p->y); if (d < bd) { bd = d; o = q - bats; } }
      for (; p->acc >= 1; p->acc--) {
        if (o < 0) { if (liveCount(p->owner) >= MAXBATS) break; o = newBat(p->owner); bats[o].cx = bats[o].tx = p->x; bats[o].cy = bats[o].ty = p->y; }
        double ux, uy; do { ux = (rnd() - 0.5) * 2; uy = (rnd() - 0.5) * 2; } while (ux * ux + uy * uy > 1);
        if (!spawn(p->owner, p->x + ux * p->r, p->y + uy * p->r, o)) { p->acc = 0; break; }
      }
    }
  }

  for (int k = 0; k < nlive; k++) { // nlive grows when a battalion splits; the new half is busy
    Bat *o = &bats[liveIds[k]]; if (!o->n || tick < o->busy) continue;
    for (int j = 0; j < nrules[o->side]; j++) {
      Target t; const Rule *r = &rules[o->side][j]; if (!test(o, r, &t)) continue;
      act(o, r->then, &t, (long)j * 1000000 + t.bat * 500000L + t.id); break;
    }
  }
  if (!ended) {
    int n[2], pl[2]; totals(n, pl); int o0 = !n[0] && !pl[0], o1 = !n[1] && !pl[1];
    if (o0 || o1) { ended = wipe = 1; winner = o0 && o1 ? -1 : o0 ? 1 : 0; }
    else if (tick >= endTick) { ended = 1; winner = pl[0] != pl[1] ? (pl[0] > pl[1] ? 0 : 1) : n[0] != n[1] ? (n[0] > n[1] ? 0 : 1) : -1; }
  }
}

static float cxs[N + 16], cys[N + 16];
static int cidx[N + 16];
static double cpush[N + 16], DX[N + 16], DY[N + 16], DD[N + 16], F[N + 16]; // neighbours that push the current unit
static int JJ[N + 16], KK[N + 16];
static void step(void) {
  if (ended) return;
  tick++;
  if (tick % THINK == 0) think();
  static int start[GW * GH + 1], at[GW * GH], foes[2][GW * GH]; static uint16_t cell[N]; static int list[N]; int n = 0;
  memset(at, 0, sizeof at); memset(foes, 0, sizeof foes);
  for (int i = 0; i < N; i++) if (alive[i]) { int c = (int)((double)y[i] / CELL) * GW + (int)((double)x[i] / CELL); cell[i] = c; at[c]++; foes[i < MAXPER][c]++; list[n++] = i; } // foes[s][c]: units hostile to side s
  start[0] = 0; for (int c = 0; c < GW * GH; c++) { start[c + 1] = start[c] + at[c]; at[c] = start[c]; }
  for (int k = n - 1; k >= 0; k--) { int i = list[k], q = at[cell[i]]++; cxs[q] = x[i]; cys[q] = y[i]; cidx[q] = i; cpush[q] = PUSH[role[i]]; } // descending index, like the JS linked lists
  memset(dmg, 0, sizeof dmg);
  static uint8_t close[2][GW * GH]; memset(close, 0, sizeof close); // close[s][c]: a foe of side s stands in the 3x3 cells round c
  for (int s = 0; s < 2; s++) for (int c = 0; c < GW * GH; c++) if (foes[s][c]) for (int gy = c / GW - 1; gy <= c / GW + 1; gy++) for (int gx = c % GW - 1; gx <= c % GW + 1; gx++) if (gy >= 0 && gy < GH && gx >= 0 && gx < GW) close[s][gy * GW + gx] = 1;
  const __m512i LANES = _mm512_setr_epi32(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15);
  const __m512d sep2 = _mm512_set1_pd(SEP * SEP);
  for (int k = 0; k < n; k++) {
    int i = list[k], side = i >= MAXPER, ro = role[i], cx = cell[i] % GW, cy = cell[i] / GW, foe = -1;
    double X = x[i], Y = y[i], sx = 0, sy = 0, fd = SIGHT * SIGHT, spd = SPEED[ro];
    const __m512d VX = _mm512_set1_pd(X), VY = _mm512_set1_pd(Y); const __m256i VI = _mm256_set1_epi32(i); int nh = 0;
    const __m512 FX = _mm512_set1_ps(x[i]), FY = _mm512_set1_ps(y[i]);
    const int ax = X > SEP ? (int)((X - SEP) / CELL) : 0, bx = (int)((X + SEP) / CELL), ay = Y > SEP ? (int)((Y - SEP) / CELL) : 0, by = (int)((Y + SEP) / CELL);
    for (int gy = ay; gy <= by && gy < GH; gy++) for (int gx = ax; gx <= bx && gx < GW; gx++) // who pushes us: float prefilter with a margin, the exact double test follows
      for (int c = gy * GW + gx, q = start[c], s1 = start[c + 1]; q < s1; q += 16) {
        __mmask16 in = s1 - q < 16 ? (1u << (s1 - q)) - 1 : 0xffff;
        __m512 dx = _mm512_sub_ps(FX, _mm512_loadu_ps(cxs + q)), dy = _mm512_sub_ps(FY, _mm512_loadu_ps(cys + q)), dd = _mm512_fmadd_ps(dx, dx, _mm512_mul_ps(dy, dy));
        __mmask16 hit = _mm512_mask_cmp_ps_mask(in, dd, _mm512_set1_ps(SEP * SEP + 0.01f), _CMP_LT_OQ);
        _mm512_storeu_si512(JJ + nh, _mm512_maskz_compress_epi32(hit, _mm512_add_epi32(_mm512_set1_epi32(q), LANES))); nh += __builtin_popcount(hit);
      }
    if (close[side][cell[i]]) for (int gy = cy > 0 ? cy - 1 : 0; gy <= cy + 1 && gy < GH; gy++) for (int gx = cx > 0 ? cx - 1 : 0; gx <= cx + 1 && gx < GW; gx++) { // nearest foe
      int c = gy * GW + gx, q = side ? start[c] + foes[0][c] : start[c], s1 = side ? start[c + 1] : start[c] + foes[0][c]; // right-hand units have the high indices: they come first
      if (q == s1) continue;
      double ex = gx < cx ? X - (gx + 1) * CELL : gx > cx ? gx * CELL - X : 0, ey = gy < cy ? Y - (gy + 1) * CELL : gy > cy ? gy * CELL - Y : 0;
      if (ex * ex + ey * ey > fd) continue;
      for (; q < s1; q += 16) {
        __mmask16 in = s1 - q < 16 ? (1u << (s1 - q)) - 1 : 0xffff;
        __m512 dx = _mm512_sub_ps(FX, _mm512_loadu_ps(cxs + q)), dy = _mm512_sub_ps(FY, _mm512_loadu_ps(cys + q)), dd = _mm512_fmadd_ps(dx, dx, _mm512_mul_ps(dy, dy));
        for (unsigned near = _mm512_mask_cmp_ps_mask(in, dd, _mm512_set1_ps((float)fd + 0.01f), _CMP_LT_OQ); near; near &= near - 1) {
          int l = q + __builtin_ctz(near); double ex2 = X - cxs[l], ey2 = Y - cys[l], e = ex2 * ex2 + ey2 * ey2; if (e < fd) { fd = e; foe = cidx[l]; }
        }
      }
    }
    int m0 = nh; nh = 0;
    for (int q = 0; q < m0; q += 8) { // (SEP - d) / SEP / d * push[j] / push[i], in the JS order of operations
      __m256i J = _mm256_loadu_si256((const __m256i *)(JJ + q)); __mmask8 in = m0 - q < 8 ? (1u << (m0 - q)) - 1 : 0xff;
      __m512d dx = _mm512_sub_pd(VX, _mm512_cvtps_pd(_mm256_mmask_i32gather_ps(_mm256_setzero_ps(), in, J, cxs, 4))), dy = _mm512_sub_pd(VY, _mm512_cvtps_pd(_mm256_mmask_i32gather_ps(_mm256_setzero_ps(), in, J, cys, 4)));
      __m512d dd = _mm512_add_pd(_mm512_mul_pd(dx, dx), _mm512_mul_pd(dy, dy)), pj = _mm512_mask_i32gather_pd(_mm512_setzero_pd(), in, J, cpush, 8);
      __m256i id = _mm256_mmask_i32gather_epi32(_mm256_setzero_si256(), in, J, cidx, 4);
      __mmask8 ok = _mm512_mask_cmp_pd_mask(_mm256_mask_cmpneq_epi32_mask(in, id, VI), dd, sep2, _CMP_LT_OQ);
      __m512d d = _mm512_sqrt_pd(dd); d = _mm512_mask_blend_pd(_mm512_cmp_pd_mask(d, _mm512_setzero_pd(), _CMP_EQ_OQ), d, _mm512_set1_pd(0.01));
      __m512d f = _mm512_div_pd(_mm512_div_pd(_mm512_sub_pd(_mm512_set1_pd(SEP), d), _mm512_set1_pd(SEP)), d);
      f = _mm512_div_pd(_mm512_mul_pd(f, pj), _mm512_set1_pd(PUSH[ro]));
      _mm512_storeu_pd(DX + nh, _mm512_maskz_compress_pd(ok, dx)); _mm512_storeu_pd(DY + nh, _mm512_maskz_compress_pd(ok, dy)); _mm512_storeu_pd(DD + nh, _mm512_maskz_compress_pd(ok, dd));
      _mm512_storeu_pd(F + nh, _mm512_maskz_compress_pd(ok, f)); _mm256_storeu_si256((__m256i *)(KK + nh), _mm256_maskz_compress_epi32(ok, id)); nh += __builtin_popcount(ok);
    }
    for (int q = 0; q < nh; q++) { sx += (DD[q] ? DX[q] : (i & 1) - 0.5) * F[q]; sy += (DD[q] ? DY[q] : (KK[q] & 1) - 0.5) * F[q]; }
    Bat *o = &bats[bat[i]]; double tx, ty, v = spd;
    if (foe >= 0) {
      tx = x[foe]; ty = y[foe];
      if (ro == 0 && fd > REACH * REACH * 4) {
        double dx = tx - X, dy = ty - Y, d = sqrt(dx * dx + dy * dy), sgn = i & 2 ? 1 : -1; if (!d) d = 1;
        tx += (-dy / d * sgn + dx / d) * 18; ty += (dx / d * sgn + dy / d) * 18;
      }
      if (fd < REACH * REACH) { int diff = (ro - role[foe] + 3) % 3; dmg[foe] += DMG[ro] * (diff == 1 ? counter : diff == 2 ? 1 / counter : 1); o->hit = tick; }
    } else {
      double gx = o->hasvia ? o->vx : o->tx, gy = o->hasvia ? o->vy : o->ty, ddx = gx - X, ddy = gy - Y, dd = sqrt(ddx * ddx + ddy * ddy), off = sqrt((o->cx - X) * (o->cx - X) + (o->cy - Y) * (o->cy - Y)); if (!dd) dd = 1;
      tx = X + ddx / dd * 50 + (o->cx - X) * (off > 60 ? 0.4 : 0.02); ty = Y + ddy / dd * 50 + (o->cy - Y) * (off > 60 ? 0.4 : 0.02);
      if (ro == 0 && off < 90) v = SPEED[1] * 0.9;
      if (dd < 8) v = 0;
    }
    if (big > 0 && o->n > big) v *= fmax(0.5, big / o->n);
    double dx = tx - X, dy = ty - Y, d = sqrt(dx * dx + dy * dy), m = foe >= 0 && fd < REACH * REACH ? 0.2 : 1; if (!d) d = 1;
    vx[i] = dx / d * v * m + sx; vy[i] = dy / d * v * m + sy;
    double sp = (double)vx[i] * vx[i] + (double)vy[i] * vy[i], cap = 2 * spd; if (sp > cap * cap) { double f = cap / sqrt(sp); vx[i] = vx[i] * f; vy[i] = vy[i] * f; }
  }
  for (int k = 0; k < n; k++) {
    int i = list[k], side = i >= MAXPER; double hurt = dmg[i];
    if (hurt > 0 && shield != 1) for (int q = 0; q < nplanets; q++) { const Planet *p = &planets[q]; if (p->owner == side && d2(p->x, p->y, x[i], y[i]) <= (p->r + NEAR) * (p->r + NEAR)) { hurt *= shield; break; } }
    hp[i] = hp[i] - hurt;
    if (hp[i] <= 0) { alive[i] = 0; bats[bat[i]].n--; continue; }
    x[i] = clamp((double)x[i] + vx[i], 0, W - 1); y[i] = clamp((double)y[i] + vy[i], 0, H - 1);
  }
}
static uint32_t hash(void) {
  uint32_t h = 2166136261u; const uint32_t P = 16777619u;
  for (int i = 0; i < N; i++) { h = (h ^ (uint32_t)(alive[i] ? (int)((double)x[i] * 16) : -1)) * P; h = (h ^ (uint32_t)(alive[i] ? (int)((double)y[i] * 16) : 0)) * P; }
  h = (h ^ (uint32_t)tick) * P; for (int k = 0; k < nplanets; k++) h = (h ^ (uint32_t)planets[k].owner) * P;
  return h;
}
static void addPlanet(double px, double py, double r, int owner) { planets[nplanets++] = (Planet){ .x = px, .y = py, .r = r, .owner = owner, .prog = owner >= 0 ? 100 : 0, .by = -1 }; }
static void create(uint32_t seed, int want, double seconds, double roll) {
  rng = seed ? seed : 1; tick = ended = wipe = nbats = nplanets = nlive = 0; winner = -1; endTick = seconds * TPS;
  memset(alive, 0, sizeof alive);
  addPlanet(110, H / 2, 24, 0); addPlanet(W - 110, H / 2, 24, 1); addPlanet(W / 2, H / 2, 28, -1);
  for (int k = 0, tries = 0; k < (want - 3) / 2 && tries < 5000; tries++) {
    double px = 170 + rnd() * 380, py = 40 + rnd() * (H - 80), r = 10 + rnd() * 16; int bad = d2(W - px, H - py, px, py) < 120 * 120;
    for (int q = 0; q < nplanets && !bad; q++) bad = d2(planets[q].x, planets[q].y, px, py) < 120 * 120;
    if (bad) continue;
    addPlanet(px, py, r, -1); addPlanet(W - px, H - py, r, -1); k++;
  }
  for (int side = 0; side < 2; side++) for (int k = 2; k < nplanets; k++) { // insertion sort, ties by id
    int q = k - 2; double d = d2(planets[k].x, planets[k].y, planets[side].x, planets[side].y);
    for (; q > 0 && d2(planets[fromHome[side][q - 1]].x, planets[fromHome[side][q - 1]].y, planets[side].x, planets[side].y) > d; q--) fromHome[side][q] = fromHome[side][q - 1];
    fromHome[side][q] = k;
  }
  if (roll >= 0) { rng = (uint32_t)roll; if (!rng) rng = 1; }
  for (int side = 0; side < 2; side++) for (int b = 0; b < 3; b++) {
    int id = newBat(side); Bat *o = &bats[id]; o->tx = o->cx = planets[side].x + (side ? -60 : 60); o->ty = o->cy = planets[side].y + (b - 1) * 110;
    for (int k = 0; k < 400; k++) { double px = o->cx + (rnd() - 0.5) * 70, py = o->cy + (rnd() - 0.5) * 80; spawn(side, px, py, id); }
  }
  static const Rule start[] = { {ATTACKED, GO, 350}, {WEAKER, GO, 3}, {ALLY, FLANK, 450}, {FREE, GO, 2000}, {ENEMY, GO, 2000}, {ALWAYS, HOLD, 0} }; // DEFAULT_GAMBITS think once before the players' lists
  for (int side = 0; side < 2; side++) { memcpy(rules[side], start, sizeof start); nrules[side] = 6; }
  think();
}
int main(void) {
  long id; unsigned seed; int want; double seconds, roll;
  while (scanf("%ld %u %d %lf %lf %d %d %lf %lf %lf %lf %d", &id, &seed, &want, &seconds, &roll, &breed[0], &breed[1], &counter, &capture, &big, &shield, &late) == 12) {
    create(seed, want, seconds, roll);
    for (int s = 0; s < 2; s++) {
      if (scanf("%d", &nrules[s]) != 1 || nrules[s] < 0 || nrules[s] > 16) return 1;
      for (int k = 0; k < nrules[s]; k++) if (scanf("%d %d %lf", &rules[s][k].cond, &rules[s][k].then, &rules[s][k].p) != 3) return 1;
    }
    for (int k = 0; k < nlive; k++) bats[liveIds[k]].key = -1;
    while (!ended) step();
    int n[2], pl[2]; totals(n, pl);
    printf("%ld %d %s %d %d %d %d %d %u\n", id, winner, wipe ? "wipe" : "time", tick, n[0], n[1], pl[0], pl[1], hash()); fflush(stdout);
  }
  return 0;
}
