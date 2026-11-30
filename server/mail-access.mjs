export function mailAccessPolicy(env, publicOrigin) {
  if (!env.SHADEFLOW_MAIL_ACCESS && !publicOrigin) return null;
  const entries = JSON.parse(env.SHADEFLOW_MAIL_ACCESS || '{}');
  if (!entries || typeof entries !== 'object' || Array.isArray(entries))
    throw new Error('SHADEFLOW_MAIL_ACCESS 必须是账号授权对象');
  return new Map(
    Object.entries(entries).map(([account, grant]) => {
      if (
        !/^[\w.@-]{1,100}$/.test(account) ||
        !['administrator', 'agent', 'viewer'].includes(grant?.role) ||
        !Array.isArray(grant.mailboxes) ||
        grant.mailboxes.some((id) => typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id))
      )
        throw new Error('SHADEFLOW_MAIL_ACCESS 包含无效角色或邮箱编号');
      return [account, { role: grant.role, mailboxes: new Set(grant.mailboxes) }];
    }),
  );
}

export function mailAccount(policy, request) {
  const account = request.headers['x-shadeflow-account'];
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
  const grant = local && typeof account === 'string' && policy?.get(account);
  return {
    account: grant ? account : null,
    role: grant ? grant.role : 'viewer',
    mailboxIds: grant ? grant.mailboxes : new Set(),
  };
}

export function allowedMailboxes(account, boxes) {
  return boxes.filter((box) => account.mailboxIds.has(box.id) && box.configured);
}

export function mayWriteMail(account) {
  return account.role === 'administrator' || account.role === 'agent';
}
