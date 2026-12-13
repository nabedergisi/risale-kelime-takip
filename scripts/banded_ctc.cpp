#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <vector>

extern "C" {

// Banded CTC Viterbi forced alignment.
// log_probs: float32[T * C] (row-major, log-softmax probabilities)
// targets:   int32[L]       (token IDs, blank_id == 0)
// out_path:  int32[T]       (output aligned token ID per frame: 0 for blank, or targets[k])
// out_scores:float32[T]     (output log-prob of chosen token at each frame)
// Returns 0 on success, non-zero on failure.
int banded_forced_align(
    const float* log_probs,
    int T,
    int C,
    const int32_t* targets,
    int L,
    int blank_id,
    int band_half,
    int32_t* out_path,
    float* out_scores
) {
    const int S = 2 * L + 1;
    if (T <= 0 || L <= 0 || T < L) return 1;

    // Extended state sequence: even s -> blank_id, odd s -> targets[s/2]
    std::vector<int32_t> ext(S);
    for (int s = 0; s < S; ++s) {
        ext[s] = (s % 2 == 0) ? blank_id : targets[s / 2];
    }

    // Clamp band_half so W <= S
    int W = std::min(S, 2 * band_half + 1);
    const float NEG_INF = -1e30f;

    // Store start state index for each time step t, and uint8 backpointer (0=stay, 1=s-1, 2=s-2)
    std::vector<int32_t> s_starts(T);
    std::vector<uint8_t> bp(static_cast<size_t>(T) * static_cast<size_t>(W), 0);

    std::vector<float> prev_dp(W, NEG_INF);
    std::vector<float> curr_dp(W, NEG_INF);

    // t = 0
    int prev_s0 = 0;
    s_starts[0] = prev_s0;
    const float* lp0 = log_probs;
    if (0 < W) prev_dp[0] = lp0[ext[0]];
    if (1 < W && 1 < S) prev_dp[1] = lp0[ext[1]];

    for (int t = 1; t < T; ++t) {
        // Center state linearly interpolated from t/(T-1)
        int center = static_cast<int>(
            (static_cast<int64_t>(t) * static_cast<int64_t>(S - 1)) / std::max(1, T - 1)
        );
        int s0 = center - W / 2;
        if (s0 < 0) s0 = 0;
        if (s0 + W > S) s0 = S - W;
        s_starts[t] = s0;

        const float* lpt = log_probs + static_cast<size_t>(t) * static_cast<size_t>(C);
        uint8_t* bp_row = bp.data() + static_cast<size_t>(t) * static_cast<size_t>(W);

        for (int j = 0; j < W; ++j) {
            int s = s0 + j;
            int pj0 = s - prev_s0;
            float best = NEG_INF;
            uint8_t best_move = 0;

            // Stay at s
            if (pj0 >= 0 && pj0 < W) {
                best = prev_dp[pj0];
                best_move = 0;
            }
            // Step from s - 1
            int pj1 = pj0 - 1;
            if (s >= 1 && pj1 >= 0 && pj1 < W) {
                float v = prev_dp[pj1];
                if (v > best) {
                    best = v;
                    best_move = 1;
                }
            }
            // Skip blank: step from s - 2 if ext[s] != blank and ext[s] != ext[s-2]
            int pj2 = pj0 - 2;
            if (s >= 2 && (s % 2 == 1) && ext[s] != ext[s - 2] && pj2 >= 0 && pj2 < W) {
                float v = prev_dp[pj2];
                if (v > best) {
                    best = v;
                    best_move = 2;
                }
            }

            curr_dp[j] = (best > NEG_INF * 0.5f) ? (best + lpt[ext[s]]) : NEG_INF;
            bp_row[j] = best_move;
        }

        prev_dp.swap(curr_dp);
        prev_s0 = s0;
    }

    // Best final state: S - 1 (trailing blank) or S - 2 (last token)
    int j_last = (S - 1) - prev_s0;
    int j_prev = (S - 2) - prev_s0;
    int cur_s = S - 1;
    if (j_prev >= 0 && j_prev < W && (j_last < 0 || j_last >= W || prev_dp[j_prev] > prev_dp[j_last])) {
        cur_s = S - 2;
    }

    // Backtrack
    for (int t = T - 1; t >= 0; --t) {
        int tok = ext[cur_s];
        out_path[t] = tok;
        out_scores[t] = log_probs[static_cast<size_t>(t) * static_cast<size_t>(C) + tok];
        if (t > 0) {
            int j = cur_s - s_starts[t];
            if (j < 0 || j >= W) return 2;
            uint8_t move = bp[static_cast<size_t>(t) * static_cast<size_t>(W) + j];
            cur_s -= static_cast<int>(move);
            if (cur_s < 0) cur_s = 0;
        }
    }

    return 0;
}

}  // extern "C"
