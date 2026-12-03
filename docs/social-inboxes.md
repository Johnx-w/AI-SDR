# 社媒沟通

从一级导航进入「社媒沟通」。在 WhatsApp 收件箱中可按号码、项目、状态和关键字筛选。同一客户联系两个号码时，会话、原始消息编号和发送身份分别记录。页面以实际收件号码回复。手机布局可在会话列表、正文和联系人详情之间切换。

## 号码接入

在「渠道设置 → WhatsApp」打开接入窗口。页面在检查服务配置后显示当前可用的方式。只有一种方式时直接进入对应表单，多种方式可切换。接入后编辑收件箱，绑定项目和选择 AI 模式。

| 接入方式                | 前置条件                                                                                                           | 手机和页面同步                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Baileys 扫码            | 服务端可连通 WhatsApp Web，手机在「已关联设备」扫描页面二维码。普通 WhatsApp 和 Business App 均可尝试。            | 通过关联设备接收客户来信、手机发出的消息和页面回复。资格与实际收发逐号核对。       |
| Meta Cloud API          | WhatsApp Manager 中已有状态为已连接的 Cloud API 号码。输入同一 Meta App 的系统用户令牌、WABA ID、Phone Number ID。 | 同号共存号码的受支持一对一消息可双向同步，手机回复通过 `smb_message_echoes` 到达。 |
| Meta Cloud API 标准号码 | Meta 已为该号码开通 Cloud API，且未开通 Business App 共存。                                                        | 页面可收客户来信和发回复。同号手机收发需要开通 Business App 共存。                 |

Meta 通过管理接口核对号码和 WABA 归属、Cloud API 状态以及 `is_on_biz_app`，随后订阅已验证的 WABA。共存开通由有资格的 Solution Partner 或 Tech Provider 使用 Embedded Signup 完成。开通会解除已关联设备，受支持的设备可以重新关联。普通 WhatsApp 同号保留手机 App 可试用 Baileys，官方共存流程适用于 Business App。参考 [Meta 共存接入](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)、[手机消息事件](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes)和 [WhatsApp App 切换说明](https://faq.whatsapp.com/663543925287107)。

本次接入范围为接入后的一对一文本。媒体消息在会话中显示类别和可用说明，原件在手机查看。Meta 网页内自由文本依据最近一次通过 API 收到的客户消息计算 24 小时窗口，窗口结束后提示在手机处理。历史会话导入和 Meta 模板发送属于后续范围。[Meta 服务消息](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)

管理员可从「渠道设置 → 现有收件箱」断开连接。系统保留收件箱、项目设置和历史会话，清理本地连接凭据，暂停该号的收发并切回草稿模式。待扫码的收件箱也可断开。Baileys 在线时会向 WhatsApp 解除关联设备，远端结果无法确认时提示到手机核对。Meta 按号码停用，同一 WABA 下其他号码可继续接收事件。重新扫码或重新授权从原收件箱恢复。

### 实号盘点（2026-12-03）

| 号码或样本                        | 当前 App 与项目          | Cloud API 状态     | 保留原 App                                                   | 客户来信两端可见 | 手机发 → 页面 | 页面发 → 手机 | 依据与实测                                                                                      |
| --------------------------------- | ------------------------ | ------------------ | ------------------------------------------------------------ | ---------------- | ------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| 用户已描述的 +86 号码，尾号未提供 | Business App，项目待指定 | 用户未找到接入入口 | 当前 App 可继续使用。Baileys 待扫码；Meta 共存资格待后台核对 | 待实测           | 待实测        | 待实测        | Meta 文档支持具备资格的 Business App 号码。当前无该号码的 WhatsApp Manager 或合作伙伴授权结果。 |

现有仓库与本地配置未识别到可映射的实号。用户提到的其余号码待补充别名或尾号、区号、App 类型、项目和接入状态。逐号验收须保留测试收发记录与本地会话对应关系。接入前如果 Meta 要求迁移、切换 App 或中断现有连接，先取得号码所有人确认。

## 项目、成员与 AI

在「渠道设置 → WhatsApp 项目」设置项目名称、默认提示词、引用素材和已有的个人登录用户名。管理员管理所有号码和项目，成员可读取并回复获准项目下的会话。号码未绑定时只供管理员处理，绑定后团队随项目权限查看该号对话。变更号码所属项目时，当前会话的访问权限和引用素材随所选项目更新。

在号码「编辑」设置中可继承项目提示词或保存号码自定义提示词。回复只引用项目明确勾选的素材和 FAQ。工作区的模型沿用「API 连接」中的现有模型配置。

号码默认生成草稿。常规问题必须有项目证据并通过独立复核，且号码已明确开启自动回复，才可发出。混合问题整体评估，优惠、特殊要求、素材未覆盖或矛盾进入「待人工确认」。开启自动回复后处理新来信。切回草稿可以取消待发的自动回复。对话可查看引用来源、采用草稿编辑后发送或重新起草。

发送前检查新来信、同事回复、手机回复、项目素材和同步状态。Baileys 未完成挂起消息同步、Meta 共存号码近 24 小时未观察到手机回复回调、回调明显延迟或发送结果不明时，草稿交给人工核对。收到手机或关联设备的回复后更新会话并撤掉仍待发送的自动回复。平台收发是异步的，同一秒内收到且无法关联的未引用手机回复交给人工确认。未收到的设备事件无法用于比对，Meta 与关联设备也没有跨设备原子发送接口。需要在手机端处理的时段可以切回草稿。发送结果不明时，可等平台回执，或核对手机和页面记录后解除待确认。

## 运行配置

应用继续使用 Nginx Basic Auth。为用户创建独立登录账号，在应用环境填 `WHATSAPP_ADMIN_USERS`（逗号分隔的管理员用户名）、`SOCIAL_GATEWAY_TOKEN`（随机 32 字符以上）和 `WHATSAPP_CREDENTIAL_KEY`（32 字节随机值的 64 位十六进制字符串）。将相同的网关令牌通过仅管理员可读的 `/etc/nginx/shadeflow-social/*.conf` 设置为 `set $social_gateway_token "实际令牌";`。Nginx 以认证后的用户名覆盖请求头，应用仍只在环回地址监听。会话和加密凭据随 `OUTREACH_DB_PATH` 保存，恢复备份需要原加密密钥。

- **Baileys** 在服务端独立安装 `@whiskeysockets/baileys@7.0.0-rc13`、`pino@9.14.0`、`qrcode@1.5.4`，把安装根目录填到 `WHATSAPP_BAILEYS_RUNTIME`。本机也可指向已安装这些包的 GoodJob `whatsapp-plugin`。如部署环境依赖 HTTP(S) CONNECT 代理，可在该安装目录安装 `https-proxy-agent@9.1.0`、`undici@6.28.0`，以 `WHATSAPP_BAILEYS_PROXY_URL` 提供已有的服务器代理。UI、业务库和权限由 AI-SDR 管理。
- **Meta** 设置 `SOCIAL_WHATSAPP_APP_ID`、`SOCIAL_WHATSAPP_APP_SECRET`、`SOCIAL_WHATSAPP_WEBHOOK_TOKEN`。在 Meta App 配置 HTTPS 回调 `/api/v1/social/connections/whatsapp/webhook`，订阅 `messages`、`account_update` 与共存号码的 `smb_message_echoes`。仅这条回调对 Meta 开放，服务端核对令牌和请求原始内容的签名。号码系统用户令牌应归属同一 Meta App，拥有 `whatsapp_business_management`、`whatsapp_business_messaging` 与所选号码资产权限。

Baileys 的运行设计参考 GoodJob `whatsapp-plugin/src/server/providers` 的扫码、加密 AuthState、恢复和移动端出站事件处理，调用独立安装的上游库。两条通道发送身份由实际绑定的号码确定。AI-SDR 的构建无需安装 Baileys。[Baileys 上游](https://github.com/WhiskeySockets/Baileys)

Facebook Messenger、Instagram、X 和 LinkedIn 的连接表单保留在社媒沟通页面。本次联调范围限于 WhatsApp。

## 验收

运行 `npm run build`，然后执行 `node --test tests/social-communication.test.mjs tests/whatsapp-inbox.test.mjs tests/whatsapp-browser.test.mjs`。浏览器验收使用实际应用前端和 API，测试夹具在独立 SQLite 和本机 Basic Auth 网关运行。测试身份为 `owner / owner-test`、`helper / helper-test`、`outside / outside-test`，素材由测试写入，扫码、WebSocket、Meta Webhook、平台手机记录和模型均使用替身。故障用例包含过时回调、手机先回和发送响应超时。测试素材、账号与替身位于 `tests/`。
