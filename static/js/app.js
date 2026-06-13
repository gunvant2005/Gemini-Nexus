document.addEventListener("DOMContentLoaded", () => {
    let activeChatId = null;
    const chatsList = document.getElementById("chats-list");
    const newChatBtn = document.getElementById("new-chat-btn");
    const chatMessages = document.getElementById("chat-messages");
    const chatForm = document.getElementById("chat-form");
    const userInput = document.getElementById("user-input");
    const activeChatTitle = document.getElementById("active-chat-title");
    const searchGroundingToggle = document.getElementById("search-grounding-toggle");
    const welcomeScreen = document.getElementById("welcome-screen");

    function formatMarkdown(text) {
        if (!text) return "";
        let escaped = text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        
        let parts = escaped.split("```");
        for (let i = 1; i < parts.length; i += 2) {
            parts[i] = `<pre><code>${parts[i].trim()}</code></pre>`;
        }
        
        for (let i = 0; i < parts.length; i += 2) {
            let block = parts[i];
            block = block.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            block = block.replace(/`([^`]+)`/g, '<code>$1</code>');
            
            let lines = block.split("\n");
            let inList = false;
            for (let j = 0; j < lines.length; j++) {
                let line = lines[j].trim();
                if (line.startsWith("* ") || line.startsWith("- ")) {
                    let content = line.substring(2);
                    if (!inList) {
                        lines[j] = "<ul><li>" + content + "</li>";
                        inList = true;
                    } else {
                        lines[j] = "<li>" + content + "</li>";
                    }
                } else {
                    if (inList) {
                        lines[j] = "</ul>" + (line ? "<p>" + line + "</p>" : "");
                        inList = false;
                    } else {
                        lines[j] = line ? "<p>" + line + "</p>" : "";
                    }
                }
            }
            if (inList) {
                lines.push("</ul>");
            }
            parts[i] = lines.join("");
        }
        
        return parts.join("");
    }

    async function fetchChats() {
        try {
            const response = await fetch("/api/chats");
            const chats = await response.json();
            renderChatsList(chats);
        } catch (error) {
            console.error(error);
        }
    }

    function renderChatsList(chats) {
        chatsList.innerHTML = "";
        chats.forEach(chat => {
            const chatItem = document.createElement("div");
            chatItem.className = `chat-item ${chat.id === activeChatId ? "active" : ""}`;
            chatItem.dataset.id = chat.id;
            
            const info = document.createElement("div");
            info.className = "chat-item-info";
            
            const icon = document.createElement("i");
            icon.setAttribute("data-lucide", "message-square");
            icon.className = "chat-item-icon";
            
            const title = document.createElement("span");
            title.className = "chat-item-title";
            title.textContent = chat.title;
            
            info.appendChild(icon);
            info.appendChild(title);
            chatItem.appendChild(info);
            
            const deleteBtn = document.createElement("button");
            deleteBtn.className = "delete-chat-btn";
            
            const deleteIcon = document.createElement("i");
            deleteIcon.setAttribute("data-lucide", "trash-2");
            
            deleteBtn.appendChild(deleteIcon);
            chatItem.appendChild(deleteBtn);
            
            chatItem.addEventListener("click", () => selectChat(chat.id, chat.title));
            deleteBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                deleteChat(chat.id);
            });
            
            chatsList.appendChild(chatItem);
        });
        lucide.createIcons();
    }

    function startNewChatDraft() {
        activeChatId = null;
        activeChatTitle.textContent = "New Chat";
        chatMessages.innerHTML = "";
        chatMessages.appendChild(welcomeScreen);
        const items = chatsList.querySelectorAll(".chat-item");
        items.forEach(item => item.classList.remove("active"));
    }

    async function deleteChat(chatId) {
        try {
            await fetch("/api/chats/" + chatId, { method: "DELETE" });
            if (activeChatId === chatId) {
                activeChatId = null;
                activeChatTitle.textContent = "Select or Create a Chat";
                chatMessages.innerHTML = "";
                chatMessages.appendChild(welcomeScreen);
            }
            await fetchChats();
        } catch (error) {
            console.error(error);
        }
    }

    async function selectChat(chatId, chatTitle) {
        activeChatId = chatId;
        activeChatTitle.textContent = chatTitle;
        
        const items = chatsList.querySelectorAll(".chat-item");
        items.forEach(item => {
            if (item.dataset.id === chatId) {
                item.classList.add("active");
            } else {
                item.classList.remove("active");
            }
        });
        
        await fetchChatMessages(chatId);
    }

    async function fetchChatMessages(chatId) {
        try {
            const response = await fetch(`/api/chats/${chatId}/messages`);
            const messages = await response.json();
            
            chatMessages.innerHTML = "";
            if (messages.length === 0) {
                chatMessages.appendChild(welcomeScreen);
            } else {
                messages.forEach(msg => {
                    appendMessageToDOM(msg.role, msg.content, msg.search_queries, msg.sources);
                });
            }
            scrollToBottom();
        } catch (error) {
            console.error(error);
        }
    }

    function appendMessageToDOM(role, content, searchQueries = [], sources = []) {
        if (chatMessages.contains(welcomeScreen)) {
            chatMessages.removeChild(welcomeScreen);
        }

        const wrapper = document.createElement("div");
        wrapper.className = `message-wrapper ${role}`;

        if (role === "model" && searchQueries && searchQueries.length > 0) {
            const queryBox = document.createElement("div");
            queryBox.className = "search-queries-pill";
            
            const title = document.createElement("span");
            title.className = "search-queries-title";
            title.innerHTML = `<i data-lucide="search"></i> Google Search`;
            queryBox.appendChild(title);
            
            searchQueries.forEach(q => {
                const item = document.createElement("span");
                item.className = "search-query-item";
                item.textContent = q;
                queryBox.appendChild(item);
            });
            
            wrapper.appendChild(queryBox);
        }

        const msgDiv = document.createElement("div");
        msgDiv.className = "message";
        msgDiv.innerHTML = formatMarkdown(content);
        wrapper.appendChild(msgDiv);

        if (role === "model" && sources && sources.length > 0) {
            const sourcesDiv = document.createElement("div");
            sourcesDiv.className = "sources-container";
            
            const title = document.createElement("div");
            title.className = "sources-title";
            title.innerHTML = `<i data-lucide="link"></i> Sources`;
            sourcesDiv.appendChild(title);
            
            const list = document.createElement("div");
            list.className = "sources-list";
            
            const uniqueSources = [];
            const seenUris = new Set();
            
            sources.forEach(src => {
                if (src.uri && !seenUris.has(src.uri)) {
                    seenUris.add(src.uri);
                    uniqueSources.push(src);
                }
            });
            
            uniqueSources.forEach(src => {
                const badge = document.createElement("a");
                badge.className = "source-badge";
                badge.href = src.uri;
                badge.target = "_blank";
                badge.innerHTML = `<i data-lucide="external-link"></i> ${src.title || "Web Link"}`;
                list.appendChild(badge);
            });
            
            sourcesDiv.appendChild(list);
            wrapper.appendChild(sourcesDiv);
        }

        chatMessages.appendChild(wrapper);
        lucide.createIcons();
    }

    function showTypingIndicator() {
        const wrapper = document.createElement("div");
        wrapper.className = "message-wrapper model typing-wrapper";
        
        const indicator = document.createElement("div");
        indicator.className = "typing-indicator";
        
        for (let i = 0; i < 3; i++) {
            const dot = document.createElement("div");
            dot.className = "typing-dot";
            indicator.appendChild(dot);
        }
        
        wrapper.appendChild(indicator);
        chatMessages.appendChild(wrapper);
        scrollToBottom();
    }

    function removeTypingIndicator() {
        const wrappers = chatMessages.querySelectorAll(".typing-wrapper");
        wrappers.forEach(w => chatMessages.removeChild(w));
    }

    function showErrorMessage(errorText) {
        const wrapper = document.createElement("div");
        wrapper.className = "message-wrapper model";
        
        const errDiv = document.createElement("div");
        errDiv.className = "error-message";
        errDiv.innerHTML = `<i data-lucide="alert-circle" class="error-icon"></i> <span>${errorText}</span>`;
        
        wrapper.appendChild(errDiv);
        chatMessages.appendChild(wrapper);
        lucide.createIcons();
        scrollToBottom();
    }

    function scrollToBottom() {
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    userInput.addEventListener("input", function() {
        this.style.height = "auto";
        this.style.height = (this.scrollHeight - 20) + "px";
    });

    userInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            chatForm.dispatchEvent(new Event("submit"));
        }
    });

    chatForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const text = userInput.value.trim();
        if (!text) return;

        userInput.value = "";
        userInput.style.height = "auto";

        const isNewSession = !activeChatId;
        if (isNewSession) {
            try {
                const response = await fetch("/api/chats", { method: "POST" });
                const chat = await response.json();
                activeChatId = chat.id;
                activeChatTitle.textContent = chat.title;
            } catch (error) {
                console.error(error);
                showErrorMessage("Failed to create chat session.");
                return;
            }
        }

        appendMessageToDOM("user", text);
        showTypingIndicator();

        try {
            const response = await fetch(`/api/chats/${activeChatId}/messages`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    message: text,
                    search_enabled: searchGroundingToggle.checked
                })
            });

            const result = await response.json();
            removeTypingIndicator();

            if (response.ok) {
                appendMessageToDOM("model", result.content, result.search_queries, result.sources);
                if (isNewSession) {
                    await fetchChats();
                    activeChatTitle.textContent = result.chat_title;
                    const activeItem = chatsList.querySelector(`[data-id="${activeChatId}"]`);
                    if (activeItem) {
                        activeItem.classList.add("active");
                    }
                }
            } else {
                showErrorMessage(result.error || "An error occurred.");
            }
        } catch (error) {
            removeTypingIndicator();
            showErrorMessage("Unable to connect to the server.");
        }
        scrollToBottom();
    });

    newChatBtn.addEventListener("click", startNewChatDraft);

    const cards = document.querySelectorAll(".suggestion-card");
    cards.forEach(card => {
        card.addEventListener("click", () => {
            userInput.value = card.dataset.prompt;
            userInput.dispatchEvent(new Event("input"));
            userInput.focus();
        });
    });

    fetchChats();
});
