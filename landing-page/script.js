document.addEventListener('DOMContentLoaded', () => {

  // ==========================================
  // 1. 导航栏滚动收缩与毛玻璃背景逻辑
  // ==========================================
  const header = document.getElementById('main-header');
  
  const handleScroll = () => {
    if (window.scrollY > 20) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }
  };
  
  window.addEventListener('scroll', handleScroll);
  handleScroll(); // 初始化

  // ==========================================
  // 2. 元素滚动 Reveal 淡入淡出动画控制
  // ==========================================
  const revealElements = document.querySelectorAll('.reveal');
  
  // 顶尖黑科技：如果检测到是自动化测试/快照环境（如 Playwright 截图），在根节点上加 automated-snap 类
  if (navigator.webdriver) {
    document.documentElement.classList.add('automated-snap');
  }

  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('active');
      }
    });
  }, {
    threshold: 0.1,
    rootMargin: '0px 0px -50px 0px'
  });
  
  if (!navigator.webdriver) {
    revealElements.forEach(el => {
      revealObserver.observe(el);
    });
  }

  // 特性卡片与步骤延迟淡入
  const cards = document.querySelectorAll('.feat-card, .step-card, .faq-item');
  cards.forEach((card, index) => {
    // 渐进式延迟
    card.style.transitionDelay = `${(index % 3) * 0.15}s`;
    card.classList.add('reveal');
    revealObserver.observe(card);
  });

  // 模拟面板单独监听
  const mockupPanel = document.getElementById('mockup-panel');
  if (mockupPanel) {
    const mockupObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          mockupPanel.classList.add('revealed');
        }
      });
    }, { threshold: 0.2 });
    mockupObserver.observe(mockupPanel);
  }

  // CTA 横幅监听
  const ctaBox = document.querySelector('.cta-box');
  if (ctaBox) {
    const ctaObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          ctaBox.classList.add('revealed');
        }
      });
    }, { threshold: 0.2 });
    ctaObserver.observe(ctaBox);
  }

  // ==========================================
  // 3. 高保真“模拟控制面板”动态打字交互逻辑
  // ==========================================
  const btnExtract = document.getElementById('btn-mock-extract');
  const btnExtractText = document.getElementById('btn-extract-text');
  const hostStatus = document.getElementById('host-badge');
  const loginStatus = document.getElementById('login-status');
  const userTier = document.getElementById('user-tier');
  
  const tabJson = document.getElementById('tab-json');
  const tabLog = document.getElementById('tab-log');
  
  const consoleDisplay = document.getElementById('console-display');
  const emptyState = document.getElementById('console-empty-state');
  const codeState = document.getElementById('console-code-state');
  
  const btnCopy = document.getElementById('btn-mock-copy');
  const btnCopyText = document.getElementById('btn-copy-text');
  const btnDownload = document.getElementById('btn-mock-download');
  
  // 模拟数据源
  const mockJsonData = `{
  "auth_mode": "chatgpt",
  "OPENAI_API_KEY": null,
  "tokens": {
    "id_token": "eyJhbGciOiJub25lIiwidHlwIjoiSldUIiwiY3BhX3N5bnRoZXRpYyI6dHJ1ZX0...",
    "access_token": "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refresh_token": "",
    "account_id": "org-demo-account-id"
  },
  "last_refresh": "2026-12-06T00:00:00.000Z"
}`;

  const mockLogData = `[INFO] [10:39:11] 初始化 Codex 认证助手 (v1.3.0) 检测进程...
[SUCCESS] [10:39:11] 宿主 Chromium 扩展环境就绪。
[INFO] [10:39:12] 正在检测 https://chatgpt.com/api/auth/session 会话状态...
[SUCCESS] [10:39:12] 已识别当前登录账号（ChatGPT Plus），免手机验证直出模式就绪。
[INFO] [10:39:13] 联合解析 accessToken JWT Claims，已补全 account_id 与到期时间...
[SUCCESS] [10:39:14] 已生成兼容 Codex++ / Codex 的标准 auth.json 配置文件！`;

  let currentActiveTab = 'json'; // json | log
  let isExtracting = false;
  let hasExtracted = false;

  // 选项卡切换
  const switchTab = (tabType) => {
    if (isExtracting) return;
    currentActiveTab = tabType;
    
    if (tabType === 'json') {
      tabJson.classList.add('active');
      tabLog.classList.remove('active');
      if (hasExtracted) {
        codeState.textContent = mockJsonData;
      }
    } else {
      tabJson.classList.remove('active');
      tabLog.classList.add('active');
      if (hasExtracted) {
        codeState.textContent = mockLogData;
      }
    }
  };

  tabJson.addEventListener('click', () => switchTab('json'));
  tabLog.addEventListener('click', () => switchTab('log'));

  // 一键提取动态触发
  btnExtract.addEventListener('click', () => {
    if (isExtracting) return;
    
    // 重置状态
    isExtracting = true;
    hasExtracted = false;
    btnExtract.style.opacity = '0.7';
    btnExtractText.textContent = '抓取并验证中...';
    
    // UI 状态动态拟真变化
    hostStatus.textContent = '检索中...';
    hostStatus.style.background = 'rgba(245, 158, 11, 0.1)';
    hostStatus.style.color = 'var(--color-warning)';
    
    loginStatus.textContent = '读取Cookie中...';
    userTier.textContent = '解析身份中...';
    
    emptyState.style.display = 'none';
    codeState.style.display = 'block';
    codeState.textContent = '';
    codeState.innerHTML = '<span class="cursor"></span>';
    
    btnCopy.disabled = true;
    btnDownload.disabled = true;

    // 步骤1：模拟解析延迟与打字机输出
    setTimeout(() => {
      // 状态恢复为成功
      hostStatus.textContent = '安全连接';
      hostStatus.style.background = 'rgba(16, 185, 129, 0.1)';
      hostStatus.style.color = 'var(--color-success)';
      
      loginStatus.textContent = '检测通过';
      userTier.textContent = 'ChatGPT Plus';
      
      // 执行打字机输出动画
      const targetText = currentActiveTab === 'json' ? mockJsonData : mockLogData;
      let currentIndex = 0;
      
      const typeInterval = setInterval(() => {
        if (currentIndex < targetText.length) {
          // 在光标前面插入字符
          const char = targetText.charAt(currentIndex);
          // 为了能够优雅换行，我们临时移出光标，加字，再补上光标
          const textBefore = targetText.substring(0, currentIndex + 1);
          codeState.innerHTML = escapeHtml(textBefore) + '<span class="cursor"></span>';
          
          // 自动向下滚动代码区域
          consoleDisplay.scrollTop = consoleDisplay.scrollHeight;
          
          currentIndex += Math.ceil(targetText.length / 80); // 控制打字速度，分成若干批次保证流程紧凑
        } else {
          // 打印完成
          clearInterval(typeInterval);
          codeState.innerHTML = escapeHtml(targetText); // 移除光标
          
          isExtracting = false;
          hasExtracted = true;
          
          btnExtract.style.opacity = '1';
          btnExtractText.textContent = '解析成功！';
          setTimeout(() => {
            btnExtractText.textContent = '再次提取并解析';
          }, 3000);
          
          // 解锁操作按钮
          btnCopy.disabled = false;
          btnDownload.disabled = false;
        }
      }, 20);
      
    }, 1200);
  });

  // 安全过滤 HTML
  const escapeHtml = (text) => {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  // 复制配置动作
  btnCopy.addEventListener('click', () => {
    if (!hasExtracted || isExtracting) return;
    
    navigator.clipboard.writeText(mockJsonData).then(() => {
      const originalText = btnCopyText.textContent;
      btnCopyText.textContent = '已复制到剪贴板！';
      btnCopy.style.background = 'rgba(16, 185, 129, 0.1)';
      btnCopy.style.color = 'var(--color-success)';
      btnCopy.style.borderColor = 'rgba(16, 185, 129, 0.3)';
      
      setTimeout(() => {
        btnCopyText.textContent = originalText;
        btnCopy.style.background = '';
        btnCopy.style.color = '';
        btnCopy.style.borderColor = '';
      }, 2000);
    });
  });

  // 下载 auth.json 动作（使用 Blob URL 避免超长 data URI 文件名异常）
  btnDownload.addEventListener('click', () => {
    if (!hasExtracted || isExtracting) return;

    const blob = new Blob([mockJsonData], { type: 'application/json;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const linkElement = document.createElement('a');
    linkElement.setAttribute('href', blobUrl);
    linkElement.setAttribute('download', 'auth.json');
    document.body.appendChild(linkElement);
    linkElement.click();
    linkElement.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  });
});
