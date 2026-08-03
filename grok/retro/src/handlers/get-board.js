import { sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { readBoard } from "../lib/store.js";

/**
 * GET /api/boards/:boardId — fetch current state (§4 Get)
 */
export async function handleGetBoard(req, res, { boardId }) {
  if (req.method !== "GET") {
    methodNotAllowed(res);
    return;
  }

  const result = await readBoard(boardId);
  if (result == null) {
    sendError(res, 404, "Board not found");
    return;
  }

  sendJson(res, 200, { board: result.board });
}
