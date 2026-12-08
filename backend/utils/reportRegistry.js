import mongoose from "mongoose";
import AccessoryReport from "../model/Accesories.js";
import ClothesReport from "../model/Clothes.js";
import DocReport from "../model/Docs.js";
import ElectronicsReport from "../model/Electronics.js";
import JewelleryReport from "../model/Jewellery.js";

export const CATEGORY_MODELS = Object.freeze({
  accessories: AccessoryReport,
  clothes: ClothesReport,
  docs: DocReport,
  electronics: ElectronicsReport,
  jewellery: JewelleryReport,
});

export function resolveCategoryModel(category) {
  const key = String(category || "").trim().toLowerCase();
  return { key, model: CATEGORY_MODELS[key] || null };
}

export function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(String(id || ""));
}

export async function findReportByCategoryAndId(category, id, selectFields = null) {
  const { key, model } = resolveCategoryModel(category);
  if (!model || !isValidObjectId(id)) {
    return { category: key, model, report: null };
  }
  const query = model.findById(id);
  const report = selectFields ? await query.select(selectFields) : await query;
  return { category: key, model, report };
}
