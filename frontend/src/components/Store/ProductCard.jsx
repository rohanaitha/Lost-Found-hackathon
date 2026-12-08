import React from "react";
import { useNavigate } from "react-router-dom";
import { Star } from "lucide-react";
import { useCart } from "../../context/CartContext";

const CURRENCY_SYMBOLS = { INR: "₹", USD: "$" };

export default function ProductCard({ product }) {
  const { addToCart } = useCart();
  const navigate = useNavigate();

  function onCardClick() {
    navigate(`/store/product/${encodeURIComponent(product._id)}`);
  }

  const symbol = CURRENCY_SYMBOLS[product.price?.currency] || "";

  return (
    <div
      onClick={onCardClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onCardClick()}
      className="cursor-pointer bg-black/80 p-4 rounded-xl border border-white/10 shadow-sm flex flex-col hover:shadow-lg transition"
    >
      <div className="h-40 flex items-center justify-center mb-3 relative">
        <img
          src={product.images?.[0] || "https://via.placeholder.com/300"}
          alt={product.title}
          className="max-h-36 object-contain"
          onError={(e) => {
            e.target.onerror = null;
            e.target.src = "https://via.placeholder.com/300";
          }}
        />
        {product.images?.length > 1 && (
          <span className="absolute bottom-0 right-0 text-xs bg-black/70 text-white px-1.5 py-0.5 rounded">
            +{product.images.length - 1}
          </span>
        )}
      </div>

      {product.brand && (
        <div className="text-xs text-gray-400 uppercase tracking-wide">
          {product.brand}
        </div>
      )}
      <h3 className="text-white font-semibold text-lg">{product.title}</h3>
      {(product.category || product.subCategory) && (
        <div className="text-xs text-gray-400 mb-1">
          {product.category}
          {product.subCategory ? ` / ${product.subCategory}` : ""}
        </div>
      )}
      <p className="text-gray-300 text-sm line-clamp-2">
        {product.description}
      </p>

      {product.ratings && (
        <div className="flex items-center gap-1 mt-2 text-xs text-gray-300">
          <Star size={14} className="text-yellow-400 fill-yellow-400" />
          {product.ratings.average} ({product.ratings.totalRatings})
        </div>
      )}

      {product.tags?.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {product.tags.map((tag) => (
            <span
              key={tag}
              className="text-[10px] uppercase bg-white/10 text-yellow-300 px-2 py-0.5 rounded-full"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-auto flex items-center justify-between pt-4">
        <div>
          <div className="text-yellow-300 font-bold">
            {symbol}
            {product.price?.sellingPrice}
          </div>
          {product.price?.discount > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-gray-400 line-through">
                {symbol}
                {product.price?.mrp}
              </span>
              <span className="text-green-400">
                {product.price.discount}% off
              </span>
            </div>
          )}
          <div
            className={`text-xs mt-0.5 ${
              product.stock?.inStock ? "text-green-400" : "text-red-400"
            }`}
          >
            {product.stock?.inStock
              ? `In stock (${product.stock.quantity})`
              : "Out of stock"}
          </div>
        </div>

        <button
          onClick={(e) => {
            e.stopPropagation();
            addToCart(product, 1);
          }}
          disabled={!product.stock?.inStock}
          className="bg-yellow-400 text-black px-3 py-1 rounded-full font-semibold hover:scale-105 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Add
        </button>
      </div>
    </div>
  );
}
