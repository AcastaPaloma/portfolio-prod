// Add a project here and it appears on /projects. `image` is the original photo shown when the tile flips.
// A tile with `loop` shows that animation instead, with its title as a label; its description slides in over it.
export type Project = {
  slug: string;
  title: string;
  desc: string;
  image?: string;
  loop?: { src: string; smallSrc: string; poster: string; width: number; height: number };
  href?: string;
};

// One Cribrum seashore, cut into four windows that sit side by side on /projects.
const shore = (n: number) => ({ src: `/animation/shore-${n}.mp4`, smallSrc: `/animation/shore-${n}-small.mp4`, poster: `/animation/shore-${n}-poster.webp`, width: 540, height: 736 });

export const projects: Project[] = [
  { slug: "genie", title: "Genie Doom World Model", href: "/genie/", image: "/work/genie.jpg", desc: "Playable, action-conditioned Doom video from unlabeled footage." },
  { slug: "pi", title: "π0.7 Recreation", href: "/pi/", image: "/work/pi.jpg", desc: "A full breakdown and rebuild of Physical Intelligence’s π0.7." },
  { slug: "kuangrad", title: "Neural Net from Scratch", href: "/kuangrad/", image: "/work/kuangrad.jpg", desc: "An autograd engine where every number is its own Python object, trained on 1,000 digits I drew by hand." },
  { slug: "among-the-stars", title: "Among the Stars", image: "/work/among-the-stars.jpg", desc: "A simulation of humanity taking over space, from Mars in 2040 to 10,000 years out. Coming soon." },
  { slug: "quantum", title: "GNN Quantum Error Decoder", href: "https://isef.net/project/phys061t-sparse-gnn-decoders-for-quantum-error-correction", image: "/work/isef.jpg", desc: "ISEF Silver · Physics & Astronomy · Team Canada. Quantum error correction; sponsored by Jane Street." },
  { slug: "allot", title: "Allot", href: "https://github.com/fiona-cai/ampitup", image: "/work/allot.jpg", desc: "Hackathon winner. Calendar and event-based budgets for companies." },
  { slug: "cortesol", title: "Cortesol", href: "https://cortesol.onrender.com/", image: "/work/cortesol-tall.jpg", desc: "Critical thinking over a knowledge graph." },
  { slug: "mvpvp", title: "MvPVP", href: "https://github.com/AcastaPaloma/MvPvP", image: "/work/mvpvp.jpg", desc: "Competitive vibe coding. Build an MVP in five minutes." },
  { slug: "openlatent", title: "OpenLatent", href: "https://github.com/AcastaPaloma/openlatent", loop: shore(1), desc: "Deterministic privacy scoring for learned latents: how much patient identity an encoder still leaks." },
  { slug: "ledog", title: "Le Dog", href: "/writings/ledog", loop: shore(2), desc: "Minecraft wolves that act like real dogs, and dogs you train with treats." },
  { slug: "diffusion", title: "Pixel Art Diffusion", href: "https://github.com/AcastaPaloma/diffusion", loop: shore(3), desc: "A prompt-to-image pixel art generator, trained, then fixed by hand commit by commit." },
  { slug: "pseudo-jepa", title: "pseudo-jepa", href: "/pseudo-jepa/", loop: shore(4), desc: "A photo–caption model built from scratch in PyTorch, followed through one real forward pass." },
];
