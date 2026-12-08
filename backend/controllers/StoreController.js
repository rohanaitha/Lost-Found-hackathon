import fs from "fs";
import path from "path";
import { faker } from "@faker-js/faker";

const dataPath = path.resolve(process.cwd(), "data", "products.json");

const SPEC_KEYS = [
  "Material",
  "Battery",
  "Processor",
  "Weight",
  "Color",
  "Size",
  "Warranty",
  "Dimensions",
];

const TAG_POOL = ["bestseller", "limited", "sale", "exclusive", "new", "trending"];

// LoremFlickr only reliably resolves a subset of keywords (plurals like
// "shoes"/"tools"/"jewelry" 500 even though their singular/synonym forms work)
// so each category is pinned to a keyword that's been verified to load.
const CATEGORIES = [
  { name: "Electronics", keyword: "electronics", nouns: ["Headphones", "Speaker", "Smartwatch", "Laptop", "Camera", "Router"] },
  { name: "Footwear", keyword: "shoe", nouns: ["Sneakers", "Sandals", "Boots", "Loafers", "Running Shoes", "Heels"] },
  { name: "Tools", keyword: "tool", nouns: ["Wrench", "Hammer", "Drill", "Screwdriver Set", "Toolbox", "Pliers"] },
  { name: "Toys", keyword: "toys", nouns: ["Action Figure", "Puzzle", "Building Blocks", "Toy Car", "Plush Bear", "Board Game"] },
  { name: "Outdoors", keyword: "outdoors", nouns: ["Tent", "Backpack", "Sleeping Bag", "Camp Stove", "Lantern", "Hiking Poles"] },
  { name: "Automotive", keyword: "automotive", nouns: ["Car Cover", "Dash Cam", "Tire", "Seat Cushion", "Air Freshener", "Floor Mat"] },
  { name: "Books", keyword: "books", nouns: ["Novel", "Cookbook", "Notebook", "Comic Book", "Biography", "Journal"] },
  { name: "Garden", keyword: "gardening", nouns: ["Watering Can", "Plant Pot", "Garden Gloves", "Pruning Shears", "Trowel", "Hose"] },
  { name: "Health", keyword: "medicine", nouns: ["Vitamin Pack", "First Aid Kit", "Thermometer", "Hand Sanitizer", "Pill Organizer", "Face Mask"] },
  { name: "Jewellery", keyword: "jewellery", nouns: ["Necklace", "Bracelet", "Ring", "Earrings", "Pendant", "Anklet"] },
];

function buildImage(keyword) {
  const width = faker.number.int({ min: 400, max: 1200 });
  const height = faker.number.int({ min: 400, max: 1200 });
  const lock = faker.number.int({ min: 1, max: 100000 });
  return `https://loremflickr.com/${width}/${height}/${keyword}?lock=${lock}`;
}

function buildSpecifications() {
  const keys = faker.helpers.arrayElements(
    SPEC_KEYS,
    faker.number.int({ min: 2, max: 4 })
  );
  const specs = {};
  keys.forEach((key) => {
    specs[key] = `${faker.word.adjective()} ${faker.number.int({
      min: 100,
      max: 999,
    })}`;
  });
  return specs;
}

function generateProduct() {
  const mrp = faker.number.int({ min: 499, max: 199999 });
  const discount = faker.number.int({ min: 0, max: 60 });
  const sellingPrice = Math.round(mrp * (1 - discount / 100));
  const quantity = faker.number.int({ min: 0, max: 1000 });

  const cat = faker.helpers.arrayElement(CATEGORIES);
  const noun = faker.helpers.arrayElement(cat.nouns);
  const adjective = faker.commerce.productAdjective();

  return {
    _id: faker.database.mongodbObjectId(),
    title: `${adjective} ${noun}`,
    brand: faker.company.name(),
    category: cat.name,
    subCategory: faker.commerce.productMaterial(),
    description: faker.commerce.productDescription(),
    images: Array.from(
      { length: faker.number.int({ min: 1, max: 4 }) },
      () => buildImage(cat.keyword)
    ),
    price: {
      mrp,
      sellingPrice,
      discount,
      currency: "INR",
    },
    stock: {
      quantity,
      inStock: quantity > 0,
    },
    ratings: {
      average: Number(
        faker.number.float({ min: 0, max: 5, multipleOf: 0.1 })
      ),
      totalRatings: faker.number.int({ min: 0, max: 5000 }),
    },
    specifications: buildSpecifications(),
    variants: [],
    tags: faker.helpers.arrayElements(
      TAG_POOL,
      faker.number.int({ min: 0, max: 3 })
    ),
    createdAt: faker.date.past().toISOString(),
    updatedAt: faker.date.recent().toISOString(),
  };
}

function generateProducts(n = 80, seed) {
  if (seed !== undefined) faker.seed(seed);
  const products = Array.from({ length: n }, generateProduct);
  return { products };
}

export async function getProducts(req, res) {
  try {
    const count = Number(req.query.count || req.query.n) || 80;
    const seed = req.query.seed ? Number(req.query.seed) : undefined;

    // prefer existing file only when no explicit count/seed was requested
    if (fs.existsSync(dataPath) && !req.query.count && !req.query.n && !req.query.seed) {
      const raw = fs.readFileSync(dataPath, "utf8");
      const parsed = JSON.parse(raw);
      return res.json(parsed.products ?? parsed);
    }

    const generated = generateProducts(count, seed);

    const dir = path.dirname(dataPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dataPath, JSON.stringify(generated, null, 2), "utf8");

    return res.json(generated.products);
  } catch (err) {
    console.error("StoreController.getProducts error", err);
    return res.status(500).json({ error: "failed to load products" });
  }
}

export async function regenerateProducts(req, res) {
  try {
    const count = Number(req.body.count) || 80;
    const seed = req.body.seed ? Number(req.body.seed) : undefined;
    const generated = generateProducts(count, seed);
    const dir = path.dirname(dataPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dataPath, JSON.stringify(generated, null, 2), "utf8");
    return res.json({ ok: true, products: generated.products.length });
  } catch (err) {
    console.error("StoreController.regenerateProducts error", err);
    return res.status(500).json({ error: "failed to regenerate products" });
  }
}

export async function getProductById(req, res) {
  try {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: "product id required" });

    if (fs.existsSync(dataPath)) {
      const raw = fs.readFileSync(dataPath, "utf8");
      const parsed = JSON.parse(raw);
      const products = parsed.products || parsed;
      const found = products.find((p) => p._id === id);
      if (!found) return res.status(404).json({ error: "not found" });
      return res.json(found);
    }

    // fallback - generate and search
    const generated = generateProducts(80, 42);
    const found = generated.products.find((p) => p._id === id);
    if (!found) return res.status(404).json({ error: "not found" });
    return res.json(found);
  } catch (err) {
    console.error("getProductById error", err);
    return res.status(500).json({ error: "internal" });
  }
}
