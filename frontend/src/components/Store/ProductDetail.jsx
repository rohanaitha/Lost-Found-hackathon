import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Star } from "lucide-react";
import { fetchProductById } from "./api";
import { useCart } from "../../context/CartContext";
import EcomNavbar from "../EcomNavbar";

const CURRENCY_SYMBOLS = { INR: "₹", USD: "$" };

export default function ProductDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeImage, setActiveImage] = useState(0);
  const { addToCart } = useCart();

  useEffect(() => {
    (async () => {
      const p = await fetchProductById(id);
      setProduct(p);
      setActiveImage(0);
      setLoading(false);
    })();
  }, [id]);

  if (loading)
    return (
      <div className="min-h-screen flex items-center justify-center text-gray-700">
        Loading product...
      </div>
    );
  if (!product)
    return (
      <div className="min-h-screen flex items-center justify-center text-gray-700">
        Product not found
      </div>
    );

  const symbol = CURRENCY_SYMBOLS[product.price?.currency] || "";

  return (
    <div className="min-h-screen bg-black text-white">
      <EcomNavbar />
      <div className="p-6">
        <div className="max-w-5xl mx-auto">
          <button
            onClick={() => navigate("/store")}
            className="flex items-center gap-2 mb-6 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 transition text-white"
          >
            <ArrowLeft className="w-5 h-5" />
            Back to Store
          </button>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 bg-black/80 p-6 rounded-xl border border-white/10">
              <img
                src={
                  product.images?.[activeImage] ||
                  "https://via.placeholder.com/800"
                }
                alt={product.title}
                className="w-full object-contain max-h-96"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = "https://via.placeholder.com/800";
                }}
              />

              {product.images?.length > 1 && (
                <div className="flex gap-2 mt-3 overflow-x-auto">
                  {product.images.map((img, i) => (
                    <img
                      key={img + i}
                      src={img}
                      alt={`${product.title} ${i + 1}`}
                      onClick={() => setActiveImage(i)}
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.src = "https://via.placeholder.com/64";
                      }}
                      className={`h-16 w-16 object-cover rounded-md cursor-pointer border ${
                        i === activeImage
                          ? "border-yellow-400"
                          : "border-white/10"
                      }`}
                    />
                  ))}
                </div>
              )}

              {product.brand && (
                <div className="text-sm text-gray-400 uppercase tracking-wide mt-4">
                  {product.brand}
                </div>
              )}
              <h1 className="text-2xl font-bold mt-1 text-white">
                {product.title}
              </h1>
              {(product.category || product.subCategory) && (
                <div className="text-sm text-gray-400">
                  {product.category}
                  {product.subCategory ? ` / ${product.subCategory}` : ""}
                </div>
              )}

              {product.ratings && (
                <div className="flex items-center gap-2 mt-2 text-sm text-gray-300">
                  <Star size={16} className="text-yellow-400 fill-yellow-400" />
                  {product.ratings.average} ({product.ratings.totalRatings}{" "}
                  ratings)
                </div>
              )}

              <p className="text-gray-300 mt-4">{product.description}</p>

              {product.tags?.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-4">
                  {product.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs uppercase bg-white/10 text-yellow-300 px-2 py-1 rounded-full"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {product.specifications &&
                Object.keys(product.specifications).length > 0 && (
                  <div className="mt-6">
                    <h2 className="text-lg font-semibold mb-2">
                      Specifications
                    </h2>
                    <table className="w-full text-sm">
                      <tbody>
                        {Object.entries(product.specifications).map(
                          ([key, value]) => (
                            <tr key={key} className="border-b border-white/10">
                              <td className="py-1.5 pr-4 text-gray-400 w-1/3">
                                {key}
                              </td>
                              <td className="py-1.5 text-gray-200">{value}</td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

              {product.variants?.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-lg font-semibold mb-2">Variants</h2>
                  <div className="flex flex-wrap gap-2">
                    {product.variants.map((variant, i) => (
                      <span
                        key={i}
                        className="text-sm bg-white/10 px-3 py-1 rounded-full"
                      >
                        {typeof variant === "string"
                          ? variant
                          : JSON.stringify(variant)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-6 text-xs text-gray-500 space-y-1">
                {product.createdAt && (
                  <div>
                    Added: {new Date(product.createdAt).toLocaleDateString()}
                  </div>
                )}
                {product.updatedAt && (
                  <div>
                    Updated: {new Date(product.updatedAt).toLocaleDateString()}
                  </div>
                )}
              </div>
            </div>

            <aside className="bg-black/80 p-6 rounded-xl border border-white/10 h-fit">
              <div className="text-3xl font-bold text-yellow-400">
                {symbol}
                {product.price?.sellingPrice}
              </div>
              {product.price?.discount > 0 && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="line-through text-gray-400">
                    {symbol}
                    {product.price?.mrp}
                  </span>
                  <span className="text-green-400 text-sm">
                    {product.price.discount}% off
                  </span>
                </div>
              )}
              <div className="mt-4">
                <div
                  className={`text-sm font-medium ${
                    product.stock?.inStock ? "text-green-400" : "text-red-400"
                  }`}
                >
                  {product.stock?.inStock
                    ? `In stock (${product.stock.quantity} available)`
                    : "Out of stock"}
                </div>
              </div>
              <div className="mt-6 flex gap-3">
                <button
                  onClick={() => addToCart(product, 1)}
                  disabled={!product.stock?.inStock}
                  className="px-4 py-2 rounded-full bg-yellow-400 text-black font-semibold hover:scale-105 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Add to Cart
                </button>
                <button
                  onClick={() => alert("Buy now flow not implemented")}
                  disabled={!product.stock?.inStock}
                  className="px-4 py-2 rounded-full bg-green-500 text-black font-semibold hover:scale-105 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Buy Now
                </button>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </div>
  );
}
