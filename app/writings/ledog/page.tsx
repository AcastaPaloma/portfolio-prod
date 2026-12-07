import type { Metadata } from "next";
import styles from "../writings.module.css";

export const metadata: Metadata = {
  title: "Le Dog — Kuan Yi Wang",
  description: "Minecraft wolves that act like real dogs.",
};

// The write-up comes later. For now the page is only the trailer, as large as the viewport allows.
export default function LeDog() {
  return (
    <main className={styles.trailerPage}>
      <video
        className={styles.trailer}
        src="/writings/ledog-trailer.mp4"
        poster="/writings/ledog-trailer-poster.webp"
        width={1920}
        height={1080}
        controls
        playsInline
        preload="metadata"
        aria-label="Le Dog trailer"
      />
    </main>
  );
}
