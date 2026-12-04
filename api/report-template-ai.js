import { reportTemplateApi } from "../server/reportTemplateApi.js";

export default function handler(request, response) {
  return reportTemplateApi(request, response, process.env);
}
