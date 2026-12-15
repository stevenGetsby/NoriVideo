#!/usr/bin/env python3
"""S3 asset_extraction validator: checks topological sourceAssetId order, 900-char imagePrompt limit, turnaround layout, and name substrings."""
import json
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    items = payload.get("items")
    if not isinstance(items, list) or len(items) == 0:
        errors.append("items 必须为非空数组")
        items = []

    seen_ids = set()
    names = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            errors.append(f"items[{idx}] 必须为对象")
            continue
        asset_id = str(item.get("id") or "").strip()
        kind = str(item.get("kind") or "").strip()
        name = str(item.get("name") or "").strip()
        prompt = str(item.get("imagePrompt") or "").strip()
        if not asset_id or not name or kind not in {"character", "location", "prop"}:
            errors.append(f"items[{idx}] 缺少有效 id/kind/name")
        if asset_id in seen_ids:
            errors.append(f"资产 ID 重复：{asset_id}")
        src_id = item.get("sourceAssetId")
        if isinstance(src_id, str) and src_id.strip():
            if src_id.strip() not in seen_ids:
                errors.append(f"{name or asset_id} 的 sourceAssetId={src_id} 必须指向排序在自身之前的主体/前置资产")
        if len(prompt) > 900:
            errors.append(f"{name or asset_id} imagePrompt 超出 900 字符上限 ({len(prompt)} 字符)")
        if kind == "character" and "纯白色方块完全遮挡" not in prompt and "纯白方块" not in prompt:
            warnings.append(f"角色 {name or asset_id} imagePrompt 建议显式包含三视图纯白方块遮挡说明")
        aliases = item.get("aliases")
        if isinstance(aliases, list) and len(aliases) > 0:
            warnings.append(f"资产 {name or asset_id} aliases 建议保持空数组 []")
        if asset_id:
            seen_ids.add(asset_id)
        if name:
            names.append(name)

    for a in names:
        for b in names:
            if a != b and len(a) >= 2 and a in b:
                warnings.append(f"资产名称互为连续子串：「{a}」⊂「{b}」")

    return {
        "ok": len(errors) == 0,
        "itemCount": len(items),
        "errors": errors,
        "warnings": warnings,
    }


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
