import type { Metadata } from "next";
import Link from "next/link";
import styles from "../writings.module.css";

export const metadata: Metadata = {
  title: "Le Dog — Kuan Yi Wang",
  description: "Minecraft wolves that act like real dogs, and dogs you train with treats. Write-up coming soon.",
};

// The write-up comes later. For now the trailer leads the page.
export default function LeDog() {
  return (
    <main className={styles.post}>
      <nav className={styles.nav} aria-label="Back to writings">
        <Link href="/writings">← Writings</Link>
        <Link href="/">Kuan Yi Wang</Link>
      </nav>
      <article>
        <header className={styles.postHeader}>
          <h1>Le Dog</h1>
          <figure className={styles.heroVideo}>
            <video
              src="/writings/ledog-trailer.mp4"
              poster="/writings/ledog-trailer-poster.webp"
              width={1920}
              height={1080}
              controls
              playsInline
              preload="metadata"
              aria-label="Le Dog trailer"
            />
          </figure>
        </header>
        <div className={styles.prose}>
          <p className={styles.comingSoon}>Write-up coming soon.</p>
        </div>
      </article>
      <footer className={styles.postFooter}>
        <Link href="/projects">← Projects</Link>
        <a href="https://github.com/AcastaPaloma/le-dog" target="_blank" rel="noreferrer">Le Dog on GitHub ↗</a>
      </footer>
    </main>
  );
}
