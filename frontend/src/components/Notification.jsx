import React, { useEffect, useState } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck, Sparkles } from "lucide-react";
import PostCard from "./PostCard";
import Navbar from "./Navbar";
import BACKEND_URL from "../config";
import socket, { joinAuthenticatedUserRoom } from "../socket";
import {
  dedupeNotifications,
  getNotificationKey,
  mergeIncomingNotification,
} from "../utils/notificationUtils";

const AI_NOTIFICATION_TYPES = new Set([
  "ai_match",
  "recovery_started",
  "recovery_confirmed",
  "recovery_completed",
  "recovery_cancelled",
]);

function Notification() {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const token = localStorage.getItem("jwt_token");
    const currentUserId = localStorage.getItem("currentUserId");

    if (token && currentUserId) {
      joinAuthenticatedUserRoom(currentUserId);
    }

    const hydrateNotification = async (n, index) => {
      const baseExtras = {
        notificationKey: getNotificationKey(n) || `notification-${index}`,
        eventId: n.eventId || undefined,
        notificationType: n.type || "match",
        notificationMessage: n.message,
        notificationMatchedPosts: n.matchedPosts || [],
        notificationNewPost: n.newPost || null,
        matchId: n.matchId || n.meta?.matchId || null,
        recoveryId: n.recoveryId || null,
        createdAt: n.createdAt,
      };

      if (n.category && n.postId) {
        try {
          const res = await axios.get(
            `${BACKEND_URL}/post/${n.category}/${n.postId}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          return {
            ...res.data,
            category: n.category || res.data.category,
            ...baseExtras,
          };
        } catch {
          // Fall back to notification metadata when post is deleted or inaccessible
        }
      }

      return {
        _id: n.postId || baseExtras.notificationKey,
        itemName: n.newPost?.itemName || "Lost & Found Update",
        description: n.newPost?.description || n.message || "",
        imageUrl: n.newPost?.imageUrl || null,
        category: n.category,
        ...baseExtras,
      };
    };

    const fetchNotifications = async () => {
      if (!token) {
        setError("Please log in to view notifications.");
        setLoading(false);
        return;
      }

      try {
        const res = await axios.get(`${BACKEND_URL}/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const notifications = dedupeNotifications(res.data || []);
        if (notifications.length === 0) {
          if (active) {
            setPosts([]);
            setLoading(false);
          }
          return;
        }

        const hydrated = await Promise.all(
          notifications.map((n, i) => hydrateNotification(n, i))
        );

        if (active) {
          setPosts(dedupeNotifications(hydrated.filter(Boolean)));
        }
      } catch (err) {
        console.error("Error fetching notifications:", err);
        if (active) setError("Failed to load notifications.");
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchNotifications();

    const onRealtimeNotification = async (incoming) => {
      const hydrated = await hydrateNotification(incoming, Date.now());
      if (active) {
        setPosts((prev) => mergeIncomingNotification(prev, hydrated));
      }
    };

    socket.on("notification", onRealtimeNotification);

    return () => {
      active = false;
      socket.off("notification", onRealtimeNotification);
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white">
        <Navbar />
        <p className="text-gray-400 text-center mt-12">
          Loading notifications...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <Navbar />
      <div className="max-w-7xl mx-auto px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <button
            onClick={() => navigate("/home")}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 transition text-white text-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>

          <button
            onClick={() => navigate("/ai-matches")}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-violet-600 hover:bg-violet-500 transition text-white text-sm font-medium"
          >
            <Sparkles className="w-4 h-4" />
            Open AI Match Center
          </button>
        </div>

        {error && (
          <div className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-rose-200 text-sm">
            {error}
          </div>
        )}

        {posts.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-10 text-center text-gray-400">
            No notifications yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
            {posts.map((post) => {
              const isAiNotification = AI_NOTIFICATION_TYPES.has(
                post.notificationType
              );
              return (
                <div
                  key={post.notificationKey || post._id}
                  className="w-full flex flex-col gap-3"
                >
                  <div
                    className={`rounded-xl px-4 py-3 text-sm font-semibold shadow border ${
                      isAiNotification
                        ? "bg-violet-950/70 border-violet-400/30 text-violet-100"
                        : "bg-yellow-100 border-yellow-300 text-black text-center"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span>
                        {isAiNotification ? "✨ " : "🔔 "}
                        {post.notificationMessage}
                      </span>
                    </div>

                    {isAiNotification && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {post.matchId && (
                          <button
                            onClick={() =>
                              navigate(`/ai-matches/${post.matchId}`)
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-violet-500 hover:bg-violet-400 text-white px-3 py-1 text-xs font-medium transition"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            View Match & Verify
                          </button>
                        )}
                        {post.recoveryId && (
                          <button
                            onClick={() => navigate("/ai-recovery")}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 text-xs font-medium transition"
                          >
                            Recovery Timeline
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <PostCard post={post} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default Notification;
