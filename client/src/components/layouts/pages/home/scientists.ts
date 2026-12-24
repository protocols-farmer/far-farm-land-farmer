// src/components/layouts/pages/home/scientists.ts
// The scientists shown in the home page lobby. Editorial content written for the site,
// not data from the API.

export type Scientist = {
  id: string;
  name: string;
  field: string;
  years: string;
  /** Shown in bold: the one thing they are known for. */
  discovery: string;
  /** Two or three sentences on why it mattered. */
  whyItMattered: string;
  quote: string;
  quoteSource: string;
  /**
   * Portrait image. Leave undefined to show the drawn placeholder.
   * To use a real one, put the file in public/images/scientists/ and set e.g.
   * portrait: "/images/scientists/mendel.jpg". (Remote URLs also work if their
   * host is listed in next.config.ts images.remotePatterns.)
   */
  portrait?: string;
};

export const scientists: Scientist[] = [
  {
    id: "mendel",
    name: "Gregor Mendel",
    field: "Genetics",
    years: "1822 – 1884",
    discovery: "Worked out the laws of inheritance by crossing pea plants.",
    whyItMattered:
      "Over eight years in a monastery garden he bred and counted thousands of pea plants and found that traits pass down in predictable ratios. Almost nobody noticed in his lifetime. When his paper was rediscovered in 1900 it became the foundation of modern genetics.",
    quote:
      "The value and utility of any experiment are determined by the fitness of the material to the purpose for which it is used.",
    quoteSource: "Experiments on Plant Hybridization, 1866",
    portrait: undefined,
  },
  {
    id: "curie",
    name: "Marie Curie",
    field: "Physics & Chemistry",
    years: "1867 – 1934",
    discovery: "Discovered polonium and radium and pioneered the study of radioactivity.",
    whyItMattered:
      "She showed that radiation comes from inside the atom itself, which broke the old idea that atoms could not change. Her work opened the way to nuclear physics and to radiation treatment for cancer. She remains the only person to win Nobel Prizes in two different sciences.",
    quote: "Nothing in life is to be feared, it is only to be understood.",
    quoteSource: "Attributed",
    portrait: undefined,
  },
  {
    id: "pasteur",
    name: "Louis Pasteur",
    field: "Microbiology",
    years: "1822 – 1895",
    discovery: "Proved that germs cause fermentation and disease, and invented pasteurisation.",
    whyItMattered:
      "His experiments buried the old belief that life springs up on its own from spoiled matter. Gently heating milk and wine to kill microbes made them safe to keep and to drink. His vaccines for anthrax and rabies saved farms and lives.",
    quote: "In the fields of observation chance favours only the prepared mind.",
    quoteSource: "Lecture at the University of Lille, 1854",
    portrait: undefined,
  },
  {
    id: "lovelace",
    name: "Ada Lovelace",
    field: "Mathematics",
    years: "1815 – 1852",
    discovery: "Published the first algorithm written for a machine to carry out.",
    whyItMattered:
      "In her notes on Babbage's Analytical Engine she wrote out step by step how it could compute Bernoulli numbers. She also saw that such a machine could work with music or symbols, not only numbers. That idea of a general-purpose computer arrived a century early.",
    quote:
      "The Analytical Engine weaves algebraical patterns just as the Jacquard loom weaves flowers and leaves.",
    quoteSource: "Notes on the Analytical Engine, 1843",
    portrait: undefined,
  },
  {
    id: "darwin",
    name: "Charles Darwin",
    field: "Natural History",
    years: "1809 – 1882",
    discovery: "Explained how species change over time through natural selection.",
    whyItMattered:
      "Years of collecting, breeding pigeons and reading farmers' records led him to a simple mechanism for how life diversifies. It tied together fossils, anatomy and the spread of animals across the globe. Biology has been organised around it ever since.",
    quote: "There is grandeur in this view of life.",
    quoteSource: "On the Origin of Species, 1859",
    portrait: undefined,
  },
  {
    id: "faraday",
    name: "Michael Faraday",
    field: "Physics & Chemistry",
    years: "1791 – 1867",
    discovery: "Discovered electromagnetic induction, the principle behind generators.",
    whyItMattered:
      "A bookbinder's apprentice with little schooling, he showed that a moving magnet makes electricity flow in a wire. Every power station and electric motor rests on that experiment. He also gave public lectures to make science open to everyone.",
    quote:
      "Nothing is too wonderful to be true, if it be consistent with the laws of nature.",
    quoteSource: "Laboratory notebook, 1849",
    portrait: undefined,
  },
  {
    id: "franklin",
    name: "Rosalind Franklin",
    field: "X-ray Crystallography",
    years: "1920 – 1958",
    discovery: "Captured Photo 51, the X-ray image that revealed the double helix of DNA.",
    whyItMattered:
      "Her careful X-ray work gave the key measurements of DNA's shape. Watson and Crick used her data, without her knowledge, to build their model. She went on to map the structure of viruses before her early death.",
    quote: "Science and everyday life cannot and should not be separated.",
    quoteSource: "Letter to her father, c. 1940",
    portrait: undefined,
  },
  {
    id: "newton",
    name: "Isaac Newton",
    field: "Mathematics & Physics",
    years: "1643 – 1727",
    discovery: "Formulated the laws of motion and universal gravitation.",
    whyItMattered:
      "He showed that the same force pulls an apple to the ground and keeps the Moon in orbit. His laws made the heavens predictable with mathematics. He also co-invented calculus and split white light into colours.",
    quote: "If I have seen further it is by standing on the shoulders of Giants.",
    quoteSource: "Letter to Robert Hooke, 1675",
    portrait: undefined,
  },
  {
    id: "borlaug",
    name: "Norman Borlaug",
    field: "Agronomy",
    years: "1914 – 2009",
    discovery: "Bred high-yield, disease-resistant wheat that started the Green Revolution.",
    whyItMattered:
      "Working in the fields of Mexico for years, he crossed thousands of wheat varieties until he had short, sturdy plants that resisted rust and carried far more grain. Brought to India and Pakistan in the 1960s, they doubled harvests within a few years. His work is credited with saving hundreds of millions of people from famine.",
    quote:
      "If you desire peace, cultivate justice, but at the same time cultivate the fields to produce more bread; otherwise there will be no peace.",
    quoteSource: "Nobel Peace Prize lecture, 1970",
    portrait: undefined,
  },
  {
    id: "maxwell",
    name: "James Clerk Maxwell",
    field: "Physics",
    years: "1831 – 1879",
    discovery: "United electricity, magnetism and light in one set of equations.",
    whyItMattered:
      "He showed that light is a wave of electric and magnetic fields, and predicted other waves of the same kind that nobody had seen yet. Those waves were found soon after and became radio. Radar, TV, mobile phones and Wi-Fi all run on his equations.",
    quote: "Thoroughly conscious ignorance is the prelude to every real advance in science.",
    quoteSource: "Attributed",
    portrait: undefined,
  },
  {
    id: "fleming",
    name: "Alexander Fleming",
    field: "Bacteriology",
    years: "1881 – 1955",
    discovery: "Discovered penicillin, the first antibiotic.",
    whyItMattered:
      "In 1928 he noticed that a mould growing on a forgotten dish had killed the bacteria around it. Others later turned it into a medicine that could be made in bulk. Infections that used to kill, from a cut to pneumonia, became curable.",
    quote: "One sometimes finds what one is not looking for.",
    quoteSource: "Attributed",
    portrait: undefined,
  },
  {
    id: "noether",
    name: "Emmy Noether",
    field: "Mathematics",
    years: "1882 – 1935",
    discovery: "Proved that every symmetry in nature comes with a quantity that is conserved.",
    whyItMattered:
      "Her theorem explains why energy, momentum and charge are conserved: they follow from the laws of physics being the same everywhere and at every moment. Modern physics uses it to build its theories. She did this while long being refused a paid post because she was a woman.",
    quote:
      "My methods are really methods of working and thinking; this is why they have crept in everywhere anonymously.",
    quoteSource: "Letter to Helmut Hasse, 1931",
    portrait: undefined,
  },
  {
    id: "shannon",
    name: "Claude Shannon",
    field: "Information Theory",
    years: "1916 – 2001",
    discovery: "Showed that any message can be measured and sent as 1s and 0s.",
    whyItMattered:
      "His 1948 paper defined the bit and worked out how much information a channel can carry and how to send it without errors over a noisy line. Text, sound and pictures all became the same thing: data. Every phone call, download and stream relies on it.",
    quote:
      "The fundamental problem of communication is that of reproducing at one point either exactly or approximately a message selected at another point.",
    quoteSource: "A Mathematical Theory of Communication, 1948",
    portrait: undefined,
  },
  {
    id: "berners-lee",
    name: "Tim Berners-Lee",
    field: "Computer Science",
    years: "Born 1955",
    discovery: "Invented the World Wide Web: web pages, links and the addresses we type.",
    whyItMattered:
      "At CERN in 1989 he proposed linking documents across computers, then wrote the first browser and web server. He and CERN chose not to patent it, so anyone could build on it for free. That is why the web grew into what it is, this site included.",
    quote: "This is for everyone.",
    quoteSource: "London Olympics opening ceremony, 2012",
    portrait: undefined,
  },
];
