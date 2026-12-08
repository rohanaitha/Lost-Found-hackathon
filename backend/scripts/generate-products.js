import fs from "fs";
import path from "path";
import { faker } from "@faker-js/faker";

// Usage: node scripts/generate-products.js [count]
const count = Number(process.argv[2]) || 80;
const outDir = path.resolve(process.cwd(), "data");
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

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

function generateProducts(n, seed) {
  if (seed !== undefined) faker.seed(seed);
  const products = Array.from({ length: n }, generateProduct);
  return { products };
}

const data = generateProducts(count, 42);
const outPath = path.join(outDir, "products.json");
fs.writeFileSync(outPath, JSON.stringify(data, null, 2), "utf8");
console.log(`Wrote ${count} products to ${outPath}`);
