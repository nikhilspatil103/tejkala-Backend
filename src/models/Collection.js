const mongoose = require("mongoose");

/* A shop section ("collection") such as Rani Haar or Idols. Switching one
   off (enabled: false) hides it and all its pieces from the website. */
const collectionSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    image: { type: String, default: "" },
    order: { type: Number, default: 0, index: true },
    enabled: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: true,
    toJSON: { versionKey: false, transform: (doc, ret) => { delete ret._id; return ret; } },
  }
);

const Collection = mongoose.model("Collection", collectionSchema);

const img = (id) => `https://images.unsplash.com/photo-${id}?w=600&q=80&auto=format&fit=crop`;
const DEFAULTS = [
  { slug: "rani-haar", name: "Rani Haar", description: "Regal long necklaces fit for royalty", image: img("1601121141461-9d6647bca1ed") },
  { slug: "pendant", name: "Pendant", description: "Delicate pendants with divine motifs", image: img("1599643478518-a784e5dc4c8f") },
  { slug: "mangalsutra", name: "Mangalsutra", description: "Sacred jewellery for the blessed union", image: img("1611652022419-a9419f74343d") },
  { slug: "chain", name: "Chain", description: "Timeless chains in gold & silver", image: img("1633810542706-90e5ff7557be") },
  { slug: "idols", name: "Idols", description: "Gold & silver plated divine idols",
    image: "https://commons.wikimedia.org/wiki/Special:FilePath/Ganesh_Idol_Images_-_Metallic_%26_Marble_Ganesh_Idols_on_Display_at_a_gift_shop.jpg?width=700" },
];

/* First run only: create the five original collections. Once any exist,
   nothing is added back (so a collection you delete stays deleted). */
async function ensureDefaultCollections() {
  if (await Collection.estimatedDocumentCount()) return;
  await Collection.insertMany(DEFAULTS.map((c, i) => ({ ...c, order: i + 1 })), { ordered: false }).catch(() => {});
}

// Slugs of switched-off collections: their pieces are hidden from shoppers.
const hiddenSlugs = () => Collection.distinct("slug", { enabled: false });

module.exports = Collection;
module.exports.DEFAULTS = DEFAULTS;
module.exports.ensureDefaultCollections = ensureDefaultCollections;
module.exports.hiddenSlugs = hiddenSlugs;
