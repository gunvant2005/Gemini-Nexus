import os
import uuid
import json
import sqlite3
from flask import Flask, request, jsonify, render_template
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv()

app = Flask(__name__)

DATABASE = "chat_history.db"

def get_db():
    conn = sqlite3.connect(DATABASE)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    with sqlite3.connect(DATABASE) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS chats (
                id TEXT PRIMARY KEY,
                title TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id TEXT,
                role TEXT,
                content TEXT,
                search_queries TEXT,
                sources TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (chat_id) REFERENCES chats (id) ON DELETE CASCADE
            )
        """)
        conn.commit()

init_db()

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/chats", methods=["GET"])
def get_chats():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, title, created_at FROM chats 
        WHERE id IN (SELECT DISTINCT chat_id FROM messages) 
        ORDER BY created_at DESC
    """)
    chats = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return jsonify(chats)

@app.route("/api/chats", methods=["POST"])
def create_chat():
    chat_id = str(uuid.uuid4())
    title = "New Chat"
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("INSERT INTO chats (id, title) VALUES (?, ?)", (chat_id, title))
    conn.commit()
    conn.close()
    return jsonify({"id": chat_id, "title": title})

@app.route("/api/chats/<chat_id>", methods=["DELETE"])
def delete_chat(chat_id):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM chats WHERE id = ?", (chat_id,))
    cursor.execute("DELETE FROM messages WHERE chat_id = ?", (chat_id,))
    conn.commit()
    conn.close()
    return jsonify({"status": "success"})

@app.route("/api/chats/<chat_id>/messages", methods=["GET"])
def get_messages(chat_id):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT role, content, search_queries, sources, created_at 
        FROM messages 
        WHERE chat_id = ? 
        ORDER BY id ASC
    """, (chat_id,))
    rows = cursor.fetchall()
    messages = []
    for row in rows:
        msg = dict(row)
        if msg["search_queries"]:
            msg["search_queries"] = json.loads(msg["search_queries"])
        else:
            msg["search_queries"] = []
        if msg["sources"]:
            msg["sources"] = json.loads(msg["sources"])
        else:
            msg["sources"] = []
        messages.append(msg)
    conn.close()
    return jsonify(messages)

@app.route("/api/chats/<chat_id>/messages", methods=["POST"])
def send_message(chat_id):
    load_dotenv(override=True)
    data = request.json or {}
    user_content = data.get("message", "").strip()
    search_enabled = data.get("search_enabled", True)
    
    if not user_content:
        return jsonify({"error": "Message content cannot be empty"}), 400
        
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return jsonify({"error": "Gemini API key is not configured. Please set GEMINI_API_KEY in a .env file."}), 500
        
    try:
        conn = get_db()
        cursor = conn.cursor()
        
        cursor.execute("SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id ASC", (chat_id,))
        rows = cursor.fetchall()
        
        history = []
        for row in rows:
            history.append(types.Content(
                role=row["role"],
                parts=[types.Part.from_text(text=row["content"])]
            ))
            
        conn.close()
        
        client = genai.Client(api_key=api_key)
        
        tools = []
        if search_enabled:
            tools.append(types.Tool(google_search=types.GoogleSearch()))
            
        config = types.GenerateContentConfig(
            tools=tools if tools else None
        )
        
        model_candidates = [
            "gemini-3.5-flash",
            "gemini-2.5-flash",
            "gemini-3.1-flash-lite",
            "gemini-2.0-flash"
        ]
        
        chat = None
        response = None
        last_error = None
        
        for model_name in model_candidates:
            try:
                test_chat = client.chats.create(
                    model=model_name,
                    history=history,
                    config=config
                )
                response = test_chat.send_message(user_content)
                chat = test_chat
                break
            except Exception as e:
                last_error = e
                continue
                
        if not chat or not response:
            raise last_error
            
        model_content = response.text
        
        search_queries = []
        sources = []
        
        if response.candidates and response.candidates[0].grounding_metadata:
            meta = response.candidates[0].grounding_metadata
            if meta.web_search_queries:
                search_queries = list(meta.web_search_queries)
            if meta.grounding_chunks:
                for chunk in meta.grounding_chunks:
                    if chunk.web:
                        sources.append({
                            "title": chunk.web.title,
                            "uri": chunk.web.uri
                        })
                        
        conn = get_db()
        cursor = conn.cursor()
        
        cursor.execute(
            "INSERT INTO messages (chat_id, role, content, search_queries, sources) VALUES (?, ?, ?, ?, ?)",
            (chat_id, "user", user_content, None, None)
        )
        
        cursor.execute(
            "INSERT INTO messages (chat_id, role, content, search_queries, sources) VALUES (?, ?, ?, ?, ?)",
            (chat_id, "model", model_content, json.dumps(search_queries), json.dumps(sources))
        )
        
        cursor.execute("SELECT COUNT(*) as cnt FROM messages WHERE chat_id = ?", (chat_id,))
        msg_count = cursor.fetchone()["cnt"]
        if msg_count <= 2:
            words = user_content.split()
            new_title = " ".join(words[:4])
            if len(words) > 4:
                new_title += "..."
            cursor.execute("UPDATE chats SET title = ? WHERE id = ?", (new_title, chat_id))
            
        cursor.execute("SELECT title FROM chats WHERE id = ?", (chat_id,))
        chat_row = cursor.fetchone()
        chat_title = chat_row["title"] if chat_row else "New Chat"
        
        conn.commit()
        conn.close()
        
        return jsonify({
            "content": model_content,
            "search_queries": search_queries,
            "sources": sources,
            "chat_title": chat_title
        })
        
    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
