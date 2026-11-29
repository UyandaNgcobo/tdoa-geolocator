import numpy as np
import matplotlib.pyplot as plt


def plot_localization(mic_positions, distance_diffs, estimated_pos, show=True, save_path=None):
    mics = np.array(mic_positions, dtype=np.float64)
    est_x, est_y = estimated_pos

    # Build a 2D grid covering all mics and the estimated source with some padding
    all_x = np.append(mics[:, 0], est_x)
    all_y = np.append(mics[:, 1], est_y)
    margin = 3.0

    x_grid = np.linspace(all_x.min() - margin, all_x.max() + margin, 400)
    y_grid = np.linspace(all_y.min() - margin, all_y.max() + margin, 400)
    X, Y = np.meshgrid(x_grid, y_grid)

    fig, ax = plt.subplots(figsize=(8, 8))

    # Draw one hyperbola curve for each mic relative to Mic 0
    ref_x, ref_y = mics[0]
    d0 = np.hypot(X - ref_x, Y - ref_y)
    colors = plt.cm.tab10.colors

    for i in range(1, len(mics)):
        mx, my = mics[i]
        di = np.hypot(X - mx, Y - my)
        color = colors[(i - 1) % len(colors)]

        ax.contour(X, Y, di - d0, levels=[distance_diffs[i - 1]], colors=[color], linewidths=1.8)
        ax.plot([], [], color=color, linewidth=1.8, label=f"Hyperbola: Mic {i} vs Mic 0")

    # Plot microphones
    ax.scatter(mics[:, 0], mics[:, 1], c="navy", s=90, zorder=5, label="Microphones")
    for i, (mx, my) in enumerate(mics):
        ax.annotate(f"Mic {i}", (mx, my), textcoords="offset points", xytext=(8, 8), fontweight="bold")

    # Plot estimated sound source
    ax.scatter(est_x, est_y, c="crimson", marker="*", s=260, zorder=6, label=f"Estimated Source ({est_x:.2f}, {est_y:.2f})")

    ax.set_title("TDOA 2D Sound Source Localization")
    ax.set_xlabel("X (meters)")
    ax.set_ylabel("Y (meters)")
    ax.set_aspect("equal", adjustable="box")
    ax.grid(True, linestyle="--", alpha=0.4)
    ax.legend(loc="upper right")

    if save_path is not None:
        fig.savefig(save_path, dpi=150, bbox_inches="tight")
    if show:
        plt.show()

    plt.close(fig)
